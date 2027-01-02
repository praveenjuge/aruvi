import { Storage } from "@aruvi/core/account/Storage"
import { Webhooks } from "@aruvi/core/hooks/Webhooks"
import { Library } from "@aruvi/core/library/Library"
import { Shares } from "@aruvi/core/shares/Shares"
import { Api } from "@aruvi/api/Api"
import { UserSettings } from "@aruvi/core/UserSettings"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { caller } from "./LibraryHandlers.ts"

export const MeHandlers = HttpApiBuilder.group(Api, "me", Effect.fn(function*(handlers) {
  const settings = yield* UserSettings
  const library = yield* Library
  const storage = yield* Storage
  const webhooks = yield* Webhooks
  const shares = yield* Shares

  return handlers
    .handle("open", ({ query: { q, folder, ...rest } }) =>
      Effect.all({
        settings: settings.get,
        folders: library.listFolders,
        tags: library.listTags,
        items: library.search({ ...rest, query: q ?? "", folderId: folder }).pipe(Effect.orElseSucceed(() => null))
      }))
    .handle("settings", () => settings.get)
    .handle("updateSettings", ({ payload }) => Effect.flatMap(caller(), (c) => settings.update(c, payload)))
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
