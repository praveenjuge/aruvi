import { Storage } from "@aruvi/core/account/Storage"
import { Webhooks } from "@aruvi/core/hooks/Webhooks"
import { Shares } from "@aruvi/core/shares/Shares"
import { Api } from "@aruvi/api/Api"
import { CurrentUser } from "@aruvi/api/Authorization"
import { UserSettings } from "@aruvi/core/UserSettings"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { themselves } from "./Who.ts"

export const MeHandlers = HttpApiBuilder.group(Api, "me", Effect.fn(function*(handlers) {
  const settings = yield* UserSettings
  const storage = yield* Storage
  const webhooks = yield* Webhooks
  const shares = yield* Shares

  return handlers
    .handle("settings", () => Effect.flatMap(CurrentUser, ({ user }) => settings.get(user.id)))
    .handle("updateSettings", ({ payload }) => Effect.flatMap(CurrentUser, ({ user }) => settings.update(user.id, payload)))
    .handle("storage", () => Effect.flatMap(CurrentUser, ({ user }) => storage.usage(user.id)))
    .handle("webhooks", () => Effect.flatMap(themselves, (userId) => webhooks.list(userId)))
    .handle("createWebhook", ({ payload }) => Effect.flatMap(themselves, (userId) => webhooks.create(userId, payload.url)))
    .handle("deleteWebhook", ({ params }) => Effect.flatMap(themselves, (userId) => webhooks.remove(userId, params.id)))
    .handle("testWebhook", ({ params }) => Effect.flatMap(themselves, (userId) => webhooks.test(userId, params.id)))
    .handle("shares", ({ query }) =>
      Effect.flatMap(themselves, (userId) =>
        shares.list(userId, query.kind === undefined || query.target === undefined ? undefined : { kind: query.kind, target: query.target })))
    .handle("createShare", ({ payload }) => Effect.flatMap(themselves, (userId) => shares.create(userId, payload)))
    .handle("deleteShare", ({ params }) => Effect.flatMap(themselves, (userId) => shares.remove(userId, params.id)))
}))
