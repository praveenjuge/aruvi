import { AiJobs, defaultAiJobs } from "@aruvi/api/domain/AiSettings"
import { Limits } from "@aruvi/api/domain/Limits"
import { Context, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"

/** What the admin set for everyone. */
const InstanceSettingsData = Schema.Struct({
  /** Cloudflare's paid plan, which has no daily limits. The admin says so; Cloudflare doesn't. */
  paid: Schema.Boolean,
  /** AI is on until someone switches it off. */
  ai: Schema.Boolean,
  aiJobs: AiJobs,
  /** Cloudflare turned the last email down, because email isn't set up yet. */
  emailRefused: Schema.Boolean,
  ...Limits.fields
})
type InstanceSettingsData = typeof InstanceSettingsData.Type

const defaults: InstanceSettingsData = { paid: false, ai: true, aiJobs: defaultAiJobs, emailRefused: false, signup: "closed", accountLimit: 100, filesLimit: null, aiLimit: null }

const decode = Schema.decodeUnknownEffect(InstanceSettingsData)

export class InstanceSettings extends Context.Service<InstanceSettings, {
  readonly get: Effect.Effect<InstanceSettingsData>
  readonly update: (patch: Partial<InstanceSettingsData>) => Effect.Effect<InstanceSettingsData>
}>()("aruvi/InstanceSettings") {
  static readonly layer = Layer.effect(
    InstanceSettings,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const get = sql<{ data: string }>`SELECT data FROM instance_settings`.pipe(
        Effect.flatMap(([row]) => row === undefined ? Effect.succeed(defaults) : decode({ ...defaults, ...JSON.parse(row.data) })),
        Effect.orDie
      )
      const update = Effect.fn("InstanceSettings.update")(function*(patch: Partial<InstanceSettingsData>) {
        const next = { ...(yield* get), ...patch }
        yield* sql`
          INSERT INTO instance_settings (id, data) VALUES (1, ${JSON.stringify(next)}) ON CONFLICT (id) DO UPDATE SET data = excluded.data
        `.pipe(Effect.orDie)
        return next
      })
      return InstanceSettings.of({ get, update })
    })
  )
}
