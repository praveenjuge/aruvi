import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { StorageUsage } from "./domain/Storage.ts"
import { UserSettingsData, UserSettingsPatch } from "./domain/UserSettings.ts"
import { Authorization } from "./Authorization.ts"
import { Forbidden, NotFound } from "./Errors.ts"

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

/** A browser or app signed in to the account. */
export const ActiveSession = Schema.Struct({
  id: Schema.String,
  /** Such as "Chrome on macOS". */
  device: Schema.String,
  ipAddress: Schema.NullOr(Schema.String),
  signedInAt: Schema.Finite,
  lastActiveAt: Schema.Finite,
  /** The session making this request. */
  current: Schema.Boolean
})
export type ActiveSession = typeof ActiveSession.Type

export class MeApi extends HttpApiGroup.make("me")
  .add(
    HttpApiEndpoint.get("settings", "/settings", { success: UserSettingsData }),
    HttpApiEndpoint.patch("updateSettings", "/settings", { payload: UserSettingsPatch, success: UserSettingsData }),
    HttpApiEndpoint.get("storage", "/storage", { success: StorageUsage }),
    HttpApiEndpoint.get("agents", "/agents", { success: Schema.Array(ConnectedAgent) }),
    HttpApiEndpoint.delete("disconnectAgent", "/agents/:clientId", { params: { clientId: Schema.String }, error: NotFound }),
    // Sessions are for the person in their browser; agents can't see or end them.
    HttpApiEndpoint.get("sessions", "/sessions", { success: Schema.Array(ActiveSession), error: Forbidden }),
    HttpApiEndpoint.delete("signOutSession", "/sessions/:id", { params: { id: Schema.String }, error: [NotFound, Forbidden] }),
    HttpApiEndpoint.post("signOutOtherSessions", "/sessions/sign-out-others", {
      success: Schema.Struct({ count: Schema.Finite }),
      error: Forbidden
    })
  )
  .middleware(Authorization)
  .prefix("/api/v1/me")
{}
