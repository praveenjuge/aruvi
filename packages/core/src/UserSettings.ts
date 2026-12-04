import { Clock, Context, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { UserSettingsData, type UserSettingsPatch } from "@aruvi/api/domain/UserSettings"

const defaults: UserSettingsData = { theme: "system", views: {} }

const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(UserSettingsData))

export class UserSettings extends Context.Service<UserSettings, {
  readonly get: (userId: string) => Effect.Effect<UserSettingsData>
  readonly update: (userId: string, patch: UserSettingsPatch) => Effect.Effect<UserSettingsData>
}>()("aruvi/UserSettings") {
  static readonly layer = Layer.effect(
    UserSettings,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient

      const get = (userId: string) =>
        sql<{ data: string }>`SELECT data FROM user_settings WHERE user_id = ${userId}`.pipe(
          Effect.flatMap(([row]) => row === undefined ? Effect.succeed(defaults) : decode(row.data)),
          Effect.map((data) => ({ ...defaults, ...data })),
          Effect.orElseSucceed(() => defaults)
        )

      const update = (userId: string, patch: UserSettingsPatch) =>
        Effect.gen(function*() {
          const current = yield* get(userId)
          const next: UserSettingsData = {
            theme: patch.theme ?? current.theme,
            views: patch.view === undefined ? current.views : { ...current.views, [patch.view.scope]: patch.view.mode }
          }
          const now = yield* Clock.currentTimeMillis
          yield* sql`
            INSERT INTO user_settings (user_id, data, updated_at) VALUES (${userId}, ${JSON.stringify(next)}, ${now})
            ON CONFLICT (user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
          `
          return next
        }).pipe(Effect.orDie)

      return UserSettings.of({ get, update })
    })
  )
}
