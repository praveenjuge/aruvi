import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Share, ShareInput, ShareKind } from "./domain/Feed.ts"
import { Access, ApiToken, NewApiToken, NewWebhook, Webhook } from "./domain/Access.ts"
import { StorageUsage } from "./domain/Storage.ts"
import { UserSettingsData, UserSettingsPatch } from "./domain/UserSettings.ts"
import { Authorization } from "./Authorization.ts"
import { BadRequest, Forbidden, NotFound } from "./Errors.ts"

/** An agent the person signed in with OAuth. */
export const ConnectedAgent = Schema.Struct({
  clientId: Schema.String,
  name: Schema.String,
  /** The site that vouches for the agent: a Client ID Metadata Document's host, or Aruvi itself. */
  host: Schema.NullOr(Schema.String),
  icon: Schema.NullOr(Schema.String),
  connectedAt: Schema.NullOr(Schema.Finite),
  lastUsedAt: Schema.NullOr(Schema.Finite),
  /** `read` when the person limited the agent to reading. */
  access: Access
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
    // Tokens, agent access and webhooks are for the person; agents can't widen their own access.
    HttpApiEndpoint.patch("setAgentAccess", "/agents/:clientId", {
      params: { clientId: Schema.String },
      payload: Schema.Struct({ access: Access }),
      error: [NotFound, Forbidden]
    }),
    HttpApiEndpoint.get("tokens", "/tokens", { success: Schema.Array(ApiToken), error: Forbidden }),
    HttpApiEndpoint.post("createToken", "/tokens", {
      payload: Schema.Struct({ name: Schema.String.check(Schema.isMaxLength(100)), access: Access }),
      success: NewApiToken,
      error: [BadRequest, Forbidden]
    }),
    HttpApiEndpoint.delete("deleteToken", "/tokens/:id", { params: { id: Schema.String }, error: [NotFound, Forbidden] }),
    HttpApiEndpoint.get("webhooks", "/webhooks", { success: Schema.Array(Webhook), error: Forbidden }),
    HttpApiEndpoint.post("createWebhook", "/webhooks", {
      payload: Schema.Struct({ url: Schema.String.check(Schema.isMaxLength(2000)) }),
      success: NewWebhook,
      error: [BadRequest, Forbidden]
    }),
    HttpApiEndpoint.delete("deleteWebhook", "/webhooks/:id", { params: { id: Schema.String }, error: [NotFound, Forbidden] }),
    HttpApiEndpoint.post("testWebhook", "/webhooks/:id/test", { params: { id: Schema.String }, success: Webhook, error: [NotFound, Forbidden] }),
    // Shared links publish part of the library, so only the person makes them, never an agent.
    HttpApiEndpoint.get("shares", "/shares", {
      query: { kind: Schema.optional(ShareKind), target: Schema.optional(Schema.String) },
      success: Schema.Array(Share),
      error: Forbidden
    }),
    HttpApiEndpoint.post("createShare", "/shares", { payload: ShareInput, success: Share, error: [BadRequest, NotFound, Forbidden] }),
    HttpApiEndpoint.delete("deleteShare", "/shares/:id", { params: { id: Schema.String }, error: [NotFound, Forbidden] }),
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
