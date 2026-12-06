import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { StorageUsage } from "./domain/Storage.ts"
import { UserSettingsData, UserSettingsPatch } from "./domain/UserSettings.ts"
import { Authorization } from "./Authorization.ts"
import { NotFound } from "./Errors.ts"

/** An agent the person signed in with OAuth. */
export const ConnectedAgent = Schema.Struct({
  clientId: Schema.String,
  name: Schema.String,
  /** The site that vouches for the agent: a Client ID Metadata Document's host, or Aruvi itself. */
  host: Schema.NullOr(Schema.String),
  icon: Schema.NullOr(Schema.String),
  connectedAt: Schema.NullOr(Schema.Finite),
  lastUsedAt: Schema.NullOr(Schema.Finite)
})
export type ConnectedAgent = typeof ConnectedAgent.Type

export class MeApi extends HttpApiGroup.make("me")
  .add(
    HttpApiEndpoint.get("settings", "/settings", { success: UserSettingsData }),
    HttpApiEndpoint.patch("updateSettings", "/settings", { payload: UserSettingsPatch, success: UserSettingsData }),
    HttpApiEndpoint.get("storage", "/storage", { success: StorageUsage }),
    HttpApiEndpoint.get("agents", "/agents", { success: Schema.Array(ConnectedAgent) }),
    HttpApiEndpoint.delete("disconnectAgent", "/agents/:clientId", { params: { clientId: Schema.String }, error: NotFound })
  )
  .middleware(Authorization)
  .prefix("/api/v1/me")
{}
