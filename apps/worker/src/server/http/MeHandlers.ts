import { Storage } from "@aruvi/core/account/Storage"
import { Webhooks } from "@aruvi/core/hooks/Webhooks"
import { Shares } from "@aruvi/core/shares/Shares"
import { Api } from "@aruvi/api/Api"
import { UserSettings } from "@aruvi/core/UserSettings"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

export const MeHandlers = HttpApiBuilder.group(Api, "me", Effect.fn(function*(handlers) {
  const settings = yield* UserSettings
  const storage = yield* Storage
  const webhooks = yield* Webhooks
  const shares = yield* Shares

  return handlers
    .handle("settings", () => settings.get)
    .handle("updateSettings", ({ payload }) => settings.update(payload))
    .handle("storage", () => storage.usage)
    .handle("webhooks", () => webhooks.list)
    .handle("createWebhook", ({ payload }) => webhooks.create(payload.url))
    .handle("deleteWebhook", ({ params }) => webhooks.remove(params.id))
    .handle("testWebhook", ({ params }) => webhooks.test(params.id))
    .handle("shares", ({ query }) =>
      shares.list(query.kind === undefined || query.target === undefined ? undefined : { kind: query.kind, target: query.target }))
    .handle("createShare", ({ payload }) => shares.create(payload))
    .handle("deleteShare", ({ params }) => shares.remove(params.id))
}))
