import { Api } from "@aruvi/core/api/Api"
import { CurrentUser } from "@aruvi/core/api/Authorization"
import { NotFound } from "@aruvi/core/api/Errors"
import { UserSettings } from "@aruvi/core/UserSettings"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { ConnectedAgents } from "../ConnectedAgents.ts"

export const MeHandlers = HttpApiBuilder.group(Api, "me", Effect.fn(function*(handlers) {
  const settings = yield* UserSettings
  const agents = yield* ConnectedAgents
  return handlers
    .handle("settings", () => Effect.flatMap(CurrentUser, ({ user }) => settings.get(user.id)))
    .handle("updateSettings", ({ payload }) => Effect.flatMap(CurrentUser, ({ user }) => settings.update(user.id, payload)))
    .handle("agents", () => Effect.flatMap(CurrentUser, ({ user }) => agents.list(user.id)))
    .handle("disconnectAgent", ({ params }) =>
      Effect.gen(function*() {
        const { user } = yield* CurrentUser
        const done = yield* agents.disconnect(user.id, params.clientId)
        if (!done) return yield* new NotFound({ message: "That agent isn't connected." })
      }))
}))
