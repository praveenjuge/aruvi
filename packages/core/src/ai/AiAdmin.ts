import { Context, DateTime, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { decodeRows } from "../Database.ts"
import type { AiJobs, InstanceAi } from "@aruvi/api/domain/AiSettings"
import { Jobs } from "../jobs/Jobs.ts"
import { AiSettings } from "./AiSettings.ts"
import { WorkersAi } from "./WorkersAi.ts"

const decodeUsage = decodeRows(Schema.Struct({ kind: Schema.String, requests: Schema.Finite, tokens: Schema.Finite }))

/**
 * Switching AI and its jobs on and off. The admin does this once for
 * everyone. Every change queues the AI work it unlocks.
 */
export class AiAdmin extends Context.Service<AiAdmin, {
  /** Whether AI is on, what it used in the last 30 days, and how much is waiting. */
  readonly instance: Effect.Effect<InstanceAi>
  /** Switches AI on or off as a whole. */
  readonly setEnabled: (enabled: boolean) => Effect.Effect<void>
  /** Switches AI jobs on or off. Switching one on catches every library up. */
  readonly setJobs: (patch: { readonly [K in keyof AiJobs]?: boolean | undefined }) => Effect.Effect<void>
  /** Queues AI work for every library, for items saved while AI was off. */
  readonly backfillAll: Effect.Effect<void>
}>()("aruvi/AiAdmin") {
  static readonly layer = Layer.effect(
    AiAdmin,
    Effect.gen(function*() {
      const settings = yield* AiSettings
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
          enabled: yield* settings.enabled,
          pausedUntil: workersAi?.pausedUntil() ?? null,
          jobs: yield* settings.jobs,
          usage: usage.map((row) => ({ kind: row.kind, requests: Number(row.requests), tokens: Number(row.tokens) })),
          pending: pending?.n ?? 0
        } satisfies InstanceAi
      })

      const setJobs = Effect.fn("AiAdmin.setJobs")(function*(patch: { readonly [K in keyof AiJobs]?: boolean | undefined }) {
        const before = yield* settings.jobs
        const after = yield* settings.setJobs(Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)))
        const turnedOn = (Object.keys(after) as Array<keyof AiJobs>).some((key) => after[key] && !before[key])
        if (turnedOn) yield* backfillAll
      })

      const setEnabled = Effect.fn("AiAdmin.setEnabled")(function*(enabled: boolean) {
        yield* settings.setEnabled(enabled)
        if (enabled) yield* backfillAll
      })

      return AiAdmin.of({ instance, setEnabled, setJobs, backfillAll })
    })
  )
}
