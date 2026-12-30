import { Api } from "@aruvi/api/Api"
import { CurrentUser } from "@aruvi/api/Authorization"
import { Forbidden, NotFound } from "@aruvi/api/Errors"
import { ApiTokens } from "@aruvi/core/account/ApiTokens"
import { Effect } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Auth } from "../Auth.ts"
import { ConnectedAgents } from "../ConnectedAgents.ts"
import { Sessions } from "../Sessions.ts"
import { themselves } from "./Who.ts"

export const AccountHandlers = HttpApiBuilder.group(Api, "account", Effect.fn(function*(handlers) {
  const agents = yield* ConnectedAgents
  const sessions = yield* Sessions
  const auth = yield* Auth
  const apiTokens = yield* ApiTokens

  /** The person and the browser session making this request. */
  const thisSession = Effect.gen(function*() {
    const userId = yield* themselves
    const { headers } = yield* HttpServerRequest.HttpServerRequest
    const session = yield* auth.sessionUser(new Headers(headers as Record<string, string>))
    if (session === undefined) return yield* new Forbidden({ message: "Sign in to continue." })
    return { userId, sessionId: session.sessionId }
  })

  return handlers
    .handle("agents", () => Effect.flatMap(CurrentUser, ({ user }) => agents.list(user.id)))
    .handle("disconnectAgent", ({ params }) =>
      Effect.gen(function*() {
        const { user } = yield* CurrentUser
        const done = yield* agents.disconnect(user.id, params.clientId)
        if (!done) return yield* new NotFound({ message: "That agent isn't connected." })
      }))
    .handle("setAgentAccess", ({ params, payload }) =>
      Effect.gen(function*() {
        const userId = yield* themselves
        const done = yield* agents.setAccess(userId, params.clientId, payload.access)
        if (!done) return yield* new NotFound({ message: "That agent isn't connected." })
      }))
    .handle("tokens", () => Effect.flatMap(themselves, (userId) => apiTokens.list(userId)))
    .handle("createToken", ({ payload }) => Effect.flatMap(themselves, (userId) => apiTokens.create(userId, payload.name, payload.access)))
    .handle("deleteToken", ({ params }) => Effect.flatMap(themselves, (userId) => apiTokens.remove(userId, params.id)))
    .handle("sessions", () => Effect.flatMap(thisSession, ({ userId, sessionId }) => sessions.list(userId, sessionId)))
    .handle("signOutSession", ({ params }) =>
      Effect.gen(function*() {
        const userId = yield* themselves
        const done = yield* sessions.signOut(userId, params.id)
        if (!done) return yield* new NotFound({ message: "That device is already signed out." })
      }))
    .handle("signOutOtherSessions", () =>
      Effect.flatMap(thisSession, ({ userId, sessionId }) => Effect.map(sessions.signOutOthers(userId, sessionId), (count) => ({ count }))))
}))
