import { AiJobs, defaultAiJobs } from "@aruvi/api/domain/AiSettings"
import { Context, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { WorkersAi } from "./WorkersAi.ts"

const decodeJobs = Schema.decodeUnknownOption(Schema.fromJsonString(AiJobs))

/** Whether AI is on for this Aruvi, and which of its jobs run. */
export class AiSettings extends Context.Service<AiSettings, {
  /** AI is on until someone switches it off. */
  readonly enabled: Effect.Effect<boolean>
  readonly setEnabled: (enabled: boolean) => Effect.Effect<void>
  readonly jobs: Effect.Effect<AiJobs>
  readonly setJobs: (jobs: Partial<AiJobs>) => Effect.Effect<AiJobs>
  /** The jobs that run now, or nothing while AI is off. */
  readonly running: Effect.Effect<AiJobs | undefined>
}>()("aruvi/AiSettings") {
  static readonly layer = Layer.effect(
    AiSettings,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const available = (yield* WorkersAi) !== undefined

      const jobs = sql<{ value: string }>`SELECT value FROM instance_settings WHERE key = 'aiJobs'`.pipe(
        Effect.map(([row]): AiJobs => {
          const stored = row === undefined ? undefined : decodeJobs(row.value)
          return stored === undefined || stored._tag === "None" ? defaultAiJobs : { ...defaultAiJobs, ...stored.value }
        }),
        Effect.orDie
      )
      const setJobs = (patch: Partial<AiJobs>) =>
        Effect.gen(function*() {
          const next = { ...(yield* jobs), ...patch }
          yield* sql`
            INSERT INTO instance_settings (key, value) VALUES ('aiJobs', ${JSON.stringify(next)})
            ON CONFLICT (key) DO UPDATE SET value = excluded.value
          `.pipe(Effect.orDie)
          return next
        })

      const enabled = !available
        ? Effect.succeed(false)
        : sql`SELECT 1 FROM instance_settings WHERE key = 'aiOff'`.pipe(Effect.map((rows) => rows.length === 0), Effect.orDie)
      const setEnabled = (on: boolean) =>
        (on ? sql`DELETE FROM instance_settings WHERE key = 'aiOff'` : sql`INSERT OR REPLACE INTO instance_settings (key, value) VALUES ('aiOff', 'true')`).pipe(
          Effect.asVoid,
          Effect.orDie
        )

      const running = Effect.flatMap(enabled, (on) => on ? jobs : Effect.undefined)
      return AiSettings.of({ enabled, setEnabled, jobs, setJobs, running })
    })
  )
}
