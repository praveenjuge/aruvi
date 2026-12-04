import { Schema } from "effect"

/** Settings the admin changes in the admin page. */
export const InstanceSettingsData = Schema.Struct({
  signupEnabled: Schema.Boolean,
  /** Let saved links on private networks (such as a home server) be fetched. Off by default. */
  allowPrivateNetworkFetch: Schema.Boolean
})
export type InstanceSettingsData = typeof InstanceSettingsData.Type
export type InstanceSettingsPatch = { readonly [K in keyof InstanceSettingsData]?: InstanceSettingsData[K] | undefined }
