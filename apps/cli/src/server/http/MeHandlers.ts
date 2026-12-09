import { ApiTokens } from "@aruvi/core/account/ApiTokens"
import { Storage } from "@aruvi/core/account/Storage"
import { Webhooks } from "@aruvi/core/hooks/Webhooks"
import { Shares } from "@aruvi/core/shares/Shares"
import { Api } from "@aruvi/api/Api"
import { CurrentUser } from "@aruvi/api/Authorization"
import { Forbidden, NotFound } from "@aruvi/api/Errors"
import { UserSettings } from "@aruvi/core/UserSettings"
import { Effect } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Auth } from "../Auth.ts"
import { ConnectedAgents } from "../ConnectedAgents.ts"
import { Sessions } from "../Sessions.ts"

export const MeHandlers = HttpApiBuilder.group(Api, "me", Effect.fn(function*(handlers) {
  const settings = yield* UserSettings
  const agents = yield* ConnectedAgents
  const storage = yield* Storage
  const sessions = yield* Sessions
  const auth = yield* Auth
  const apiTokens = yield* ApiTokens
  const webhooks = yield* Webhooks
  const shares = yield* Shares

  /** The person and the browser session making this request. Agents are turned away. */
  const signedIn = Effect.gen(function*() {
    const { user, actor } = yield* CurrentUser
    const request = yield* HttpServerRequest.HttpServerRequest
    const session = actor._tag === "Person"
      ? yield* auth.sessionUser(new Headers(request.headers as Record<string, string>))
      : undefined
    if (session === undefined) return yield* new Forbidden({ message: "Only you can do this, from Aruvi itself." })
    return { userId: user.id, sessionId: session.sessionId }
  })

  return handlers
    .handle("settings", () => Effect.flatMap(CurrentUser, ({ user }) => settings.get(user.id)))
    .handle("updateSettings", ({ payload }) => Effect.flatMap(CurrentUser, ({ user }) => settings.update(user.id, payload)))
    .handle("storage", () => Effect.flatMap(CurrentUser, ({ user }) => storage.usage(user.id)))
    .handle("agents", () => Effect.flatMap(CurrentUser, ({ user }) => agents.list(user.id)))
    .handle("disconnectAgent", ({ params }) =>
      Effect.gen(function*() {
        const { user } = yield* CurrentUser
        const done = yield* agents.disconnect(user.id, params.clientId)
        if (!done) return yield* new NotFound({ message: "That agent isn't connected." })
      }))
    .handle("setAgentAccess", ({ params, payload }) =>
      Effect.gen(function*() {
        const { userId } = yield* signedIn
        const done = yield* agents.setAccess(userId, params.clientId, payload.access)
        if (!done) return yield* new NotFound({ message: "That agent isn't connected." })
      }))
    .handle("tokens", () => Effect.flatMap(signedIn, ({ userId }) => apiTokens.list(userId)))
    .handle("createToken", ({ payload }) => Effect.flatMap(signedIn, ({ userId }) => apiTokens.create(userId, payload.name, payload.access)))
    .handle("deleteToken", ({ params }) => Effect.flatMap(signedIn, ({ userId }) => apiTokens.remove(userId, params.id)))
    .handle("webhooks", () => Effect.flatMap(signedIn, ({ userId }) => webhooks.list(userId)))
    .handle("createWebhook", ({ payload }) => Effect.flatMap(signedIn, ({ userId }) => webhooks.create(userId, payload.url)))
    .handle("deleteWebhook", ({ params }) => Effect.flatMap(signedIn, ({ userId }) => webhooks.remove(userId, params.id)))
    .handle("testWebhook", ({ params }) => Effect.flatMap(signedIn, ({ userId }) => webhooks.test(userId, params.id)))
    .handle("shares", ({ query }) =>
      Effect.flatMap(signedIn, ({ userId }) =>
        shares.list(userId, query.kind === undefined || query.target === undefined ? undefined : { kind: query.kind, target: query.target })))
    .handle("createShare", ({ payload }) => Effect.flatMap(signedIn, ({ userId }) => shares.create(userId, payload)))
    .handle("deleteShare", ({ params }) => Effect.flatMap(signedIn, ({ userId }) => shares.remove(userId, params.id)))
    .handle("sessions", () => Effect.flatMap(signedIn, ({ userId, sessionId }) => sessions.list(userId, sessionId)))
    .handle("signOutSession", ({ params }) =>
      Effect.gen(function*() {
        const { userId } = yield* signedIn
        const done = yield* sessions.signOut(userId, params.id)
        if (!done) return yield* new NotFound({ message: "That device is already signed out." })
      }))
    .handle("signOutOtherSessions", () =>
      Effect.flatMap(signedIn, ({ userId, sessionId }) => Effect.map(sessions.signOutOthers(userId, sessionId), (count) => ({ count }))))
}))
