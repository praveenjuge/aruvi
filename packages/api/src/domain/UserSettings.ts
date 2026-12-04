import { Schema } from "effect"

export const Theme = Schema.Literals(["system", "light", "dark"])
export type Theme = typeof Theme.Type

export const ViewMode = Schema.Literals(["grid", "list"])
export type ViewMode = typeof ViewMode.Type

/** Per-person preferences. `views` holds grid or list per folder id, `"all"` for the main view. */
export const UserSettingsData = Schema.Struct({
  theme: Theme,
  views: Schema.Record(Schema.String, ViewMode)
})
export type UserSettingsData = typeof UserSettingsData.Type

export const UserSettingsPatch = Schema.Struct({
  theme: Schema.optional(Theme),
  view: Schema.optional(Schema.Struct({ scope: Schema.String.check(Schema.isMaxLength(64)), mode: ViewMode }))
})
export type UserSettingsPatch = typeof UserSettingsPatch.Type
