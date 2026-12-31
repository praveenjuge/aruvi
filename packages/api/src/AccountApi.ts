import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Access, ApiToken, NewApiToken } from "./domain/Access.ts"
import { Authorization, OnlyThemselves } from "./Authorization.ts"
import { BadRequest, NotFound } from "./Errors.ts"

export const ConnectedAgent = Schema.Struct({
  clientId: Schema.String,
  name: Schema.String,
  host: Schema.NullOr(Schema.String),
  icon: Schema.NullOr(Schema.String),
  connectedAt: Schema.NullOr(Schema.Finite),
  lastUsedAt: Schema.NullOr(Schema.Finite),
  access: Access
})
export type ConnectedAgent = typeof ConnectedAgent.Type

export const ActiveSession = Schema.Struct({
  id: Schema.String,
  device: Schema.String,
  ipAddress: Schema.NullOr(Schema.String),
  signedInAt: Schema.Finite,
  lastActiveAt: Schema.Finite,
  current: Schema.Boolean
})
export type ActiveSession = typeof ActiveSession.Type

export class AccountApi extends HttpApiGroup.make("account")
  .add(
    // Tokens and agents are for the person: an agent can't see or disconnect the others, or widen its own access.
    HttpApiEndpoint.get("agents", "/agents", { success: Schema.Array(ConnectedAgent) }),
    HttpApiEndpoint.delete("disconnectAgent", "/agents/:clientId", { params: { clientId: Schema.String }, error: NotFound }),
    HttpApiEndpoint.patch("setAgentAccess", "/agents/:clientId", {
      params: { clientId: Schema.String },
      payload: Schema.Struct({ access: Access }),
      error: NotFound
    }),
    HttpApiEndpoint.get("tokens", "/tokens", { success: Schema.Array(ApiToken) }),
    HttpApiEndpoint.post("createToken", "/tokens", {
      payload: Schema.Struct({ name: Schema.String.check(Schema.isMaxLength(100)), access: Access }),
      success: NewApiToken,
      error: BadRequest
    }),
    HttpApiEndpoint.delete("deleteToken", "/tokens/:id", { params: { id: Schema.String }, error: NotFound }),
    // Sessions are for the person in their browser; agents can't see or end them.
    HttpApiEndpoint.get("sessions", "/sessions", { success: Schema.Array(ActiveSession) }),
    HttpApiEndpoint.delete("signOutSession", "/sessions/:id", { params: { id: Schema.String }, error: NotFound }),
    HttpApiEndpoint.post("signOutOtherSessions", "/sessions/sign-out-others", {
      success: Schema.Struct({ count: Schema.Finite })
    })
  )
  .middleware(OnlyThemselves)
  .middleware(Authorization)
  .prefix("/api/v1/account")
{}
