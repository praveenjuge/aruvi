import { DateTime, Effect, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { BadRequest } from "@aruvi/api/Errors"
import { decodeRows } from "../Database.ts"
import type { AiJobs, AiSetupInput, InstanceAi, MyAi } from "@aruvi/api/domain/AiSettings"
import { Jobs } from "../jobs/Jobs.ts"
import { Ai } from "./Ai.ts"
import { AiSettings } from "./AiSettings.ts"

const allUsers = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  return (yield* sql<{ id: string }>`SELECT id FROM user`.pipe(Effect.orDie)).map((row) => row.id)
})

const decodeUsage = decodeRows(Schema.Struct({ kind: Schema.String, requests: Schema.Finite, tokens: Schema.Finite }))

/** The instance's AI setup, what it used in the last 30 days, and how much is waiting. */
export const instanceAi = Effect.fn("AiAdmin.instance")(function*() {
  const settings = yield* AiSettings
  const sql = yield* SqlClient.SqlClient
  const since = DateTime.formatIsoDate(DateTime.subtract(yield* DateTime.now, { days: 30 }))
  const usage = yield* sql`
    SELECT kind, SUM(requests) AS requests, SUM(tokens) AS tokens FROM ai_usage WHERE day >= ${since}
    GROUP BY kind ORDER BY kind
  `.pipe(Effect.orDie, Effect.flatMap(decodeUsage))
  const [pending] = yield* sql<{ n: number }>`
    SELECT COUNT(*) AS n FROM effect_queue WHERE queue_name = 'ai' AND state IN ('pending', 'processing')
  `.pipe(Effect.orElseSucceed(() => [{ n: 0 }]))
  return {
    setup: yield* settings.instance,
    jobs: yield* settings.jobs,
    usage: usage.map((row) => ({ kind: row.kind, requests: Number(row.requests), tokens: Number(row.tokens) })),
    pending: pending?.n ?? 0
  } satisfies InstanceAi
})

/** A person's own AI setup, and whether the instance default covers them. */
export const myAi = Effect.fn("AiAdmin.mine")(function*(userId: string) {
  const settings = yield* AiSettings
  const own = yield* settings.user(userId)
  const instance = yield* settings.instance
  return { own, usesDefault: own === null && instance !== null, defaultAvailable: instance !== null } satisfies MyAi
})

/**
 * Checks a setup against the provider, saves it, and queues AI work for the
 * libraries it covers. A setup that doesn't work is never saved.
 */
export const configureAi = Effect.fn("AiAdmin.configure")(function*(scope: { userId: string } | "instance", input: AiSetupInput) {
  const settings = yield* AiSettings
  const ai = yield* Ai
  const jobs = yield* Jobs
  if (input.provider === "openai-compatible" && (input.baseUrl ?? "").trim() === "") {
    return yield* new BadRequest({ message: "Add the address of the OpenAI-compatible server." })
  }
  for (const url of [input.baseUrl, input.embedding?.baseUrl]) {
    if (url != null && url.trim() !== "" && !/^https?:\/\/[^\s]+$/i.test(url.trim())) {
      return yield* new BadRequest({ message: "Server addresses start with http:// or https://." })
    }
  }
  const setup = yield* settings.plan(scope, input)
  const probe = yield* ai.probe(setup).pipe(Effect.mapError((error) => new BadRequest({ message: error.message })))
  if (setup.embedding !== null && (probe.dimensions === null || probe.dimensions < 1)) {
    return yield* new BadRequest({ message: "The embedding model didn't return a vector." })
  }
  yield* settings.save(scope, setup, probe.dimensions)
  const users = scope === "instance" ? yield* settings.usersOnDefault : [scope.userId]
  for (const userId of users) yield* jobs.backfill(userId)
})

/** Removes a setup. A person who removes their own falls back to the instance default. */
export const clearAi = Effect.fn("AiAdmin.clear")(function*(scope: { userId: string } | "instance") {
  const settings = yield* AiSettings
  yield* settings.clear(scope)
  if (scope !== "instance" && (yield* settings.instance) !== null) yield* (yield* Jobs).backfill(scope.userId)
})

/** Switches AI jobs on or off. Switching one on catches every library up. */
export const setAiJobs = Effect.fn("AiAdmin.setJobs")(function*(patch: { readonly [K in keyof AiJobs]?: boolean | undefined }) {
  const settings = yield* AiSettings
  const before = yield* settings.jobs
  const after = yield* settings.setJobs(Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)))
  const turnedOn = (Object.keys(after) as Array<keyof AiJobs>).some((key) => after[key] && !before[key])
  if (turnedOn) {
    const jobs = yield* Jobs
    for (const userId of yield* allUsers) yield* jobs.backfill(userId)
  }
})

/** Queues AI work for every library, for items saved before AI was set up. */
export const backfillAll = Effect.fn("AiAdmin.backfillAll")(function*() {
  const jobs = yield* Jobs
  for (const userId of yield* allUsers) yield* jobs.backfill(userId)
})
