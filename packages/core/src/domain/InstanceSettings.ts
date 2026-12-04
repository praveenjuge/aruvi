import { Schema } from "effect"

/** Settings the admin changes in the admin page. */
export const InstanceSettingsData = Schema.Struct({
  signupEnabled: Schema.Boolean
})
export type InstanceSettingsData = typeof InstanceSettingsData.Type
export type InstanceSettingsPatch = { readonly [K in keyof InstanceSettingsData]?: InstanceSettingsData[K] | undefined }
