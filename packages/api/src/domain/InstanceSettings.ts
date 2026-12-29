import { Schema } from "effect"

/** Settings the admin changes in the admin page. */
export const InstanceSettingsData = Schema.Struct({
  /** Ask GitHub once a day whether a newer Aruvi is out, and tell the admin. Off by default. */
  updateCheck: Schema.Boolean
})
export type InstanceSettingsData = typeof InstanceSettingsData.Type
export type InstanceSettingsPatch = { readonly [K in keyof InstanceSettingsData]?: InstanceSettingsData[K] | undefined }
