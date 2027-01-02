import { type Caller, orDie } from "./library/Changes.ts"
import { Library } from "./library/Library.ts"
import { Clock, Context, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import type { ItemSort } from "@aruvi/api/domain/Item"
import { UserSettingsData, type UserSettingsPatch } from "@aruvi/api/domain/UserSettings"

const defaults: UserSettingsData = { theme: "system", views: {}, sorts: {}, snapshots: true, aiInstructions: "", aiExistingTagsOnly: false }

const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(UserSettingsData))

const sortsWith = (sorts: UserSettingsData["sorts"], scope: string, sort: ItemSort | null) => {
  const { [scope]: _, ...rest } = sorts
  return sort === null ? rest : { ...rest, [scope]: sort }
}

type Kept = Required<Pick<UserSettingsData, "snapshots" | "aiInstructions" | "aiExistingTagsOnly">>

const summaryOf = (before: UserSettingsData, after: Kept) =>
  before.aiInstructions !== after.aiInstructions
    ? after.aiInstructions === "" ? "Removed the instructions for AI" : "Changed the instructions for AI"
    : before.aiExistingTagsOnly !== after.aiExistingTagsOnly
    ? after.aiExistingTagsOnly ? "Kept AI to your own tags" : "Let AI make new tags"
    : `Switched page snapshots ${after.snapshots ? "on" : "off"}`

export class UserSettings extends Context.Service<UserSettings, {
  readonly get: Effect.Effect<UserSettingsData>
  readonly update: (caller: Caller, patch: UserSettingsPatch) => Effect.Effect<UserSettingsData>
}>()("aruvi/UserSettings") {
  static readonly layer = Layer.effect(
    UserSettings,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const library = yield* Library

      const get =
        sql<{ data: string }>`SELECT data FROM settings`.pipe(
          Effect.flatMap(([row]) => row === undefined ? Effect.succeed(defaults) : decode(row.data)),
          Effect.map((data) => ({ ...defaults, ...data })),
          Effect.orElseSucceed(() => defaults)
        )

      const update = (caller: Caller, patch: UserSettingsPatch) =>
        Effect.gen(function*() {
          const current = yield* get
          const kept = {
            snapshots: patch.snapshots ?? current.snapshots,
            aiInstructions: (patch.aiInstructions ?? current.aiInstructions ?? "").trim(),
            aiExistingTagsOnly: patch.aiExistingTagsOnly ?? current.aiExistingTagsOnly ?? false
          }
          const looks: UserSettingsData = {
            ...current,
            theme: patch.theme ?? current.theme,
            views: patch.view === undefined ? current.views : { ...current.views, [patch.view.scope]: patch.view.mode },
            sorts: patch.sort === undefined ? current.sorts : sortsWith(current.sorts, patch.sort.scope, patch.sort.sort)
          }
          const now = yield* Clock.currentTimeMillis
          yield* sql`
            INSERT INTO settings (id, data, updated_at) VALUES (1, ${JSON.stringify(looks)}, ${now})
            ON CONFLICT (id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
          `
          // How the app looks isn't worth a line in the log. What becomes of the library is.
          yield* library.runChange(caller, "update-settings", (recorder) =>
            Effect.as(recorder.setSettings(kept), { result: undefined, summary: summaryOf(current, kept) }))
          return { ...looks, ...kept }
        }).pipe(orDie)

      return UserSettings.of({ get, update })
    })
  )
}
