import { Schema } from "effect"
import { ItemSort } from "./Item.ts"

export const Theme = Schema.Literals(["system", "light", "dark"])
export type Theme = typeof Theme.Type

export const ViewMode = Schema.Literals(["grid", "list"])
export type ViewMode = typeof ViewMode.Type

/**
 * Per-person preferences. `views` holds grid or list, and `sorts` the order,
 * per folder id, `"all"` for the main view. A view without a sort lists
 * newest first and ranks searches by best match.
 */
export const UserSettingsData = Schema.Struct({
  theme: Theme,
  views: Schema.Record(Schema.String, ViewMode),
  sorts: Schema.Record(Schema.String, ItemSort),
  /** Whether saving a link also keeps a snapshot of its page. On unless turned off. */
  snapshots: Schema.Boolean
})
export type UserSettingsData = typeof UserSettingsData.Type

export const UserSettingsPatch = Schema.Struct({
  theme: Schema.optional(Theme),
  snapshots: Schema.optional(Schema.Boolean),
  view: Schema.optional(Schema.Struct({ scope: Schema.String.check(Schema.isMaxLength(64)), mode: ViewMode })),
  /** A view's order; `null` goes back to the default. */
  sort: Schema.optional(Schema.Struct({ scope: Schema.String.check(Schema.isMaxLength(64)), sort: Schema.NullOr(ItemSort) }))
})
export type UserSettingsPatch = typeof UserSettingsPatch.Type
