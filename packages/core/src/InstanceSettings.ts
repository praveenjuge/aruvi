import { Context, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { AppConfig } from "./AppConfig.ts"
import { InstanceSettingsData, type InstanceSettingsPatch } from "@aruvi/api/domain/InstanceSettings"

export { InstanceSettingsData, type InstanceSettingsPatch }

const defaults: InstanceSettingsData = { signupEnabled: true, allowPrivateNetworkFetch: false, updateCheck: false }

const Row = Schema.Struct({ key: Schema.String, value: Schema.fromJsonString(Schema.Unknown) })

export class InstanceSettings extends Context.Service<InstanceSettings, {
  readonly get: Effect.Effect<InstanceSettingsData>
  readonly update: (patch: InstanceSettingsPatch) => Effect.Effect<InstanceSettingsData>
  /** True until the first account exists. */
  readonly firstRun: Effect.Effect<boolean>
  /**
   * Whether a new account may be created: always on a fresh install, so the
   * first person can become the admin, then unless the admin or
   * `ARUVI_DISABLE_SIGNUP` turned sign-ups off.
   */
  readonly signupOpen: Effect.Effect<boolean>
  readonly signupForcedOff: boolean
}>()("aruvi/InstanceSettings") {
  static readonly layer = Layer.effect(
    InstanceSettings,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const config = yield* AppConfig

      const get = Effect.gen(function*() {
        const rows = yield* sql`SELECT key, value FROM instance_settings`.pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Row)))
        )
        const stored = Object.fromEntries(rows.map((row) => [row.key, row.value]))
        return yield* Schema.decodeEffect(InstanceSettingsData)({ ...defaults, ...stored })
      }).pipe(Effect.orDie)

      const update = (patch: InstanceSettingsPatch) =>
        Effect.gen(function*() {
          for (const [key, value] of Object.entries(patch)) {
            if (value === undefined) continue
            const json = JSON.stringify(value)
            yield* sql`
              INSERT INTO instance_settings (key, value) VALUES (${key}, ${json})
              ON CONFLICT (key) DO UPDATE SET value = excluded.value
            `
          }
          return yield* get
        }).pipe(Effect.orDie)

      const firstRun = sql<{ n: number }>`SELECT COUNT(*) AS n FROM user`.pipe(
        Effect.map(([row]) => (row?.n ?? 0) === 0),
        Effect.orDie
      )

      const signupOpen = Effect.flatMap(firstRun, (first) =>
        first ? Effect.succeed(true)
        : config.signupForcedOff ? Effect.succeed(false)
        : Effect.map(get, (settings) => settings.signupEnabled))

      return InstanceSettings.of({ get, update, firstRun, signupOpen, signupForcedOff: config.signupForcedOff })
    })
  )
}
