import { Context, DateTime, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { BadRequest } from "@aruvi/api/Errors"
import { decodeRows } from "../Database.ts"
import type { AiJobs, AiSetupInput, InstanceAi } from "@aruvi/api/domain/AiSettings"
import { Jobs } from "../jobs/Jobs.ts"
import { Ai } from "./Ai.ts"
import { AiSettings } from "./AiSettings.ts"
import { WorkersAi } from "./WorkersAi.ts"

const decodeUsage = decodeRows(Schema.Struct({ kind: Schema.String, requests: Schema.Finite, tokens: Schema.Finite }))

/**
 * Setting up the install's AI and switching it off. The admin does this
 * once for everyone. Every change queues the AI work it unlocks.
 */
export class AiAdmin extends Context.Service<AiAdmin, {
  /** The instance's AI setup, what it used in the last 30 days, and how much is waiting. */
  readonly instance: Effect.Effect<InstanceAi>
  /** Checks a setup against the provider and saves it. A setup that doesn't work is never saved. */
  readonly configure: (input: AiSetupInput) => Effect.Effect<void, BadRequest>
  /** Switches AI off. */
  readonly clear: Effect.Effect<void>
  /** Switches Cloudflare's own AI on or off. */
  readonly setEnabled: (enabled: boolean) => Effect.Effect<void>
  /** Switches AI jobs on or off. Switching one on catches every library up. */
  readonly setJobs: (patch: { readonly [K in keyof AiJobs]?: boolean | undefined }) => Effect.Effect<void>
  /** Queues AI work for every library, for items saved before AI was set up. */
  readonly backfillAll: Effect.Effect<void>
}>()("aruvi/AiAdmin") {
  static readonly layer = Layer.effect(
    AiAdmin,
    Effect.gen(function*() {
      const settings = yield* AiSettings
      const ai = yield* Ai
      const jobs = yield* Jobs
      const sql = yield* SqlClient.SqlClient
      const workersAi = yield* WorkersAi

      const allUsers = sql<{ id: string }>`SELECT id FROM user`.pipe(
        Effect.map((rows) => rows.map((row) => row.id)),
        Effect.orDie
      )
      const backfillAll = Effect.flatMap(allUsers, Effect.forEach((userId) => jobs.backfill(userId), { discard: true }))

      const instance = Effect.gen(function*() {
        const since = DateTime.formatIsoDate(DateTime.subtract(yield* DateTime.now, { days: 30 }))
        const usage = yield* sql`
          SELECT kind, SUM(requests) AS requests, SUM(tokens) AS tokens FROM ai_usage WHERE day >= ${since}
          GROUP BY kind ORDER BY kind
        `.pipe(Effect.orDie, Effect.flatMap(decodeUsage))
        const [pending] = yield* sql<{ n: number }>`
          SELECT COUNT(*) AS n FROM effect_queue WHERE queue_name = 'ai' AND state IN ('pending', 'processing')
        `.pipe(Effect.orElseSucceed(() => [{ n: 0 }]))
        return {
          setup: yield* settings.setup,
          builtIn: workersAi !== undefined,
          pausedUntil: workersAi?.pausedUntil() ?? null,
          jobs: yield* settings.jobs,
          usage: usage.map((row) => ({ kind: row.kind, requests: Number(row.requests), tokens: Number(row.tokens) })),
          pending: pending?.n ?? 0
        } satisfies InstanceAi
      })

      const configure = Effect.fn("AiAdmin.configure")(function*(input: AiSetupInput) {
        if (workersAi !== undefined || input.provider === "workers-ai") {
          return yield* new BadRequest({ message: "On Cloudflare, Aruvi uses Cloudflare's own AI. Anywhere else, choose another provider." })
        }
        if (input.provider === "openai-compatible" && (input.baseUrl ?? "").trim() === "") {
          return yield* new BadRequest({ message: "Add the address of the OpenAI-compatible server." })
        }
        for (const url of [input.baseUrl, input.embedding?.baseUrl]) {
          if (url != null && url.trim() !== "" && !/^https?:\/\/[^\s]+$/i.test(url.trim())) {
            return yield* new BadRequest({ message: "Server addresses start with http:// or https://." })
          }
        }
        const setup = yield* settings.plan(input)
        const probe = yield* ai.probe(setup).pipe(Effect.mapError((error) => new BadRequest({ message: error.message })))
        if (setup.embedding !== null && (probe.dimensions === null || probe.dimensions < 1)) {
          return yield* new BadRequest({ message: "The embedding model didn't return a vector." })
        }
        yield* settings.save(setup, probe.dimensions)
        yield* backfillAll
      })

      const setJobs = Effect.fn("AiAdmin.setJobs")(function*(patch: { readonly [K in keyof AiJobs]?: boolean | undefined }) {
        const before = yield* settings.jobs
        const after = yield* settings.setJobs(Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)))
        const turnedOn = (Object.keys(after) as Array<keyof AiJobs>).some((key) => after[key] && !before[key])
        if (turnedOn) yield* backfillAll
      })

      const setEnabled = Effect.fn("AiAdmin.setEnabled")(function*(enabled: boolean) {
        if (workersAi === undefined) return
        yield* settings.setEnabled(enabled)
        if (enabled) yield* backfillAll
      })

      return AiAdmin.of({ instance, configure, clear: workersAi === undefined ? settings.clear : setEnabled(false), setEnabled, setJobs, backfillAll })
    })
  )
}
