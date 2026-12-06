import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { AiSetupInput, MyAi } from "./domain/AiSettings.ts"
import { StorageUsage } from "./domain/Storage.ts"
import { UserSettingsData, UserSettingsPatch } from "./domain/UserSettings.ts"
import { Authorization } from "./Authorization.ts"
import { BadRequest, NotFound } from "./Errors.ts"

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
    HttpApiEndpoint.delete("disconnectAgent", "/agents/:clientId", { params: { clientId: Schema.String }, error: NotFound }),
    HttpApiEndpoint.get("ai", "/ai", { success: MyAi }),
    HttpApiEndpoint.put("setAi", "/ai", { payload: AiSetupInput, success: MyAi, error: BadRequest }),
    HttpApiEndpoint.delete("clearAi", "/ai", { success: MyAi })
  )
  .middleware(Authorization)
  .prefix("/api/v1/me")
{}
