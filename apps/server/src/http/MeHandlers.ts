import { Storage } from "@aruvi/core/account/Storage"
import { AiAdmin } from "@aruvi/core/ai/AiAdmin"
import { Api } from "@aruvi/api/Api"
import { CurrentUser } from "@aruvi/api/Authorization"
import { NotFound } from "@aruvi/api/Errors"
import { UserSettings } from "@aruvi/core/UserSettings"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { ConnectedAgents } from "../ConnectedAgents.ts"

export const MeHandlers = HttpApiBuilder.group(Api, "me", Effect.fn(function*(handlers) {
  const settings = yield* UserSettings
  const agents = yield* ConnectedAgents
  const ai = yield* AiAdmin
  const storage = yield* Storage
  /** Runs a change to the person's own AI, then answers with their AI as it now stands. */
  const withAi = <E>(f: (userId: string) => Effect.Effect<void, E>) =>
    Effect.flatMap(CurrentUser, ({ user }) => f(user.id).pipe(Effect.andThen(ai.mine(user.id))))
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
    .handle("ai", () => withAi(() => Effect.void))
    .handle("setAi", ({ payload }) => withAi((userId) => ai.configure({ userId }, payload)))
    .handle("clearAi", () => withAi((userId) => ai.clear({ userId })))
}))
