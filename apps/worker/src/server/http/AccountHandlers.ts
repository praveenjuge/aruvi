import { Api } from "@aruvi/api/Api"
import { Themselves } from "@aruvi/api/Authorization"
import { Forbidden, NotFound } from "@aruvi/api/Errors"
import { ApiTokens } from "@aruvi/core/account/ApiTokens"
import { Effect } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Auth } from "../Auth.ts"
import { ConnectedAgents } from "../ConnectedAgents.ts"
import { Sessions } from "../Sessions.ts"

export const AccountHandlers = HttpApiBuilder.group(Api, "account", Effect.fn(function*(handlers) {
  const agents = yield* ConnectedAgents
  const sessions = yield* Sessions
  const auth = yield* Auth
  const apiTokens = yield* ApiTokens

  const thisSession = Effect.gen(function*() {
    const userId = yield* Themselves
    const { headers } = yield* HttpServerRequest.HttpServerRequest
    const session = yield* auth.sessionUser(new Headers(headers as Record<string, string>))
    if (session === undefined) return yield* new Forbidden({ message: "Sign in to continue." })
    return { userId, sessionId: session.sessionId }
  })

  return handlers
    .handle("agents", () => Effect.flatMap(Themselves, agents.list))
    .handle("disconnectAgent", ({ params }) =>
      Effect.gen(function*() {
        const userId = yield* Themselves
        const done = yield* agents.disconnect(userId, params.clientId)
        if (!done) return yield* new NotFound({ message: "That agent isn't connected." })
      }))
    .handle("setAgentAccess", ({ params, payload }) =>
      Effect.gen(function*() {
        const userId = yield* Themselves
        const done = yield* agents.setAccess(userId, params.clientId, payload.access)
        if (!done) return yield* new NotFound({ message: "That agent isn't connected." })
      }))
    .handle("tokens", () => Effect.flatMap(Themselves, (userId) => apiTokens.list(userId)))
    .handle("createToken", ({ payload }) => Effect.flatMap(Themselves, (userId) => apiTokens.create(userId, payload.name, payload.access)))
    .handle("deleteToken", ({ params }) => Effect.flatMap(Themselves, (userId) => apiTokens.remove(userId, params.id)))
    .handle("sessions", () => Effect.flatMap(thisSession, ({ userId, sessionId }) => sessions.list(userId, sessionId)))
    .handle("signOutSession", ({ params }) =>
      Effect.gen(function*() {
        const userId = yield* Themselves
        const done = yield* sessions.signOut(userId, params.id)
        if (!done) return yield* new NotFound({ message: "That device is already signed out." })
      }))
    .handle("signOutOtherSessions", () =>
      Effect.flatMap(thisSession, ({ userId, sessionId }) => Effect.map(sessions.signOutOthers(userId, sessionId), (count) => ({ count }))))
}))
