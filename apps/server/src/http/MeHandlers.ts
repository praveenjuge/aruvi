import { Api } from "@aruvi/core/api/Api"
import { CurrentUser } from "@aruvi/core/api/Authorization"
import { UserSettings } from "@aruvi/core/UserSettings"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

export const MeHandlers = HttpApiBuilder.group(Api, "me", Effect.fn(function*(handlers) {
  const settings = yield* UserSettings
  return handlers
    .handle("settings", () => Effect.flatMap(CurrentUser, ({ user }) => settings.get(user.id)))
    .handle("updateSettings", ({ payload }) => Effect.flatMap(CurrentUser, ({ user }) => settings.update(user.id, payload)))
}))
