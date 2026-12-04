import { Ai } from "@aruvi/core/ai/Ai"
import { clearAi, configureAi, myAi } from "@aruvi/core/ai/AiAdmin"
import { AiSettings } from "@aruvi/core/ai/AiSettings"
import { Api } from "@aruvi/core/api/Api"
import { Jobs } from "@aruvi/core/jobs/Jobs"
import { CurrentUser } from "@aruvi/core/api/Authorization"
import { NotFound } from "@aruvi/core/api/Errors"
import { UserSettings } from "@aruvi/core/UserSettings"
import { Context, Effect } from "effect"
import { SqlClient } from "effect/sql"
import { HttpApiBuilder } from "effect/http-api"
import { ConnectedAgents } from "../ConnectedAgents.ts"

export const MeHandlers = HttpApiBuilder.group(Api, "me", Effect.fn(function*(handlers) {
  const settings = yield* UserSettings
  const agents = yield* ConnectedAgents
  const context = Context.make(AiSettings, yield* AiSettings).pipe(
    Context.add(Ai, yield* Ai),
    Context.add(Jobs, yield* Jobs),
    Context.add(SqlClient.SqlClient, yield* SqlClient.SqlClient)
  )
  const withAi = <A, E>(f: (userId: string) => Effect.Effect<A, E, AiSettings | Ai | Jobs | SqlClient.SqlClient>) =>
    Effect.flatMap(CurrentUser, ({ user }) =>
      f(user.id).pipe(Effect.andThen(myAi(user.id)), Effect.provideContext(context)))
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
    .handle("ai", () => withAi(() => Effect.void))
    .handle("setAi", ({ payload }) => withAi((userId) => configureAi({ userId }, payload)))
    .handle("clearAi", () => withAi((userId) => clearAi({ userId })))
}))
