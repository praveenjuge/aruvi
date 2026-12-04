import { Context, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { AppConfig } from "./AppConfig.ts"
import { InstanceSettingsData, type InstanceSettingsPatch } from "./domain/InstanceSettings.ts"

export { InstanceSettingsData, type InstanceSettingsPatch }

const defaults: InstanceSettingsData = { signupEnabled: true, allowPrivateNetworkFetch: false }

const Row = Schema.Struct({ key: Schema.String, value: Schema.String })

export class InstanceSettings extends Context.Service<InstanceSettings, {
  readonly get: Effect.Effect<InstanceSettingsData>
  readonly update: (patch: InstanceSettingsPatch) => Effect.Effect<InstanceSettingsData>
  /** Sign-ups are open unless the admin or `ARUVI_DISABLE_SIGNUP` turned them off. */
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
        const stored = Object.fromEntries(rows.map((row) => [row.key, JSON.parse(row.value) as unknown]))
        return yield* Schema.decodeUnknownEffect(InstanceSettingsData)({ ...defaults, ...stored })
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

      const signupOpen = config.signupForcedOff
        ? Effect.succeed(false)
        : Effect.map(get, (settings) => settings.signupEnabled)

      return InstanceSettings.of({ get, update, signupOpen, signupForcedOff: config.signupForcedOff })
    })
  )
}
