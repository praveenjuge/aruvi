import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { Share, ShareInput, ShareKind } from "./domain/Feed.ts"
import { Folder, ItemPage, TagSummary } from "./domain/Item.ts"
import { NewWebhook, Webhook } from "./domain/Access.ts"
import { StorageUsage } from "./domain/Storage.ts"
import { UserSettingsData, UserSettingsPatch } from "./domain/UserSettings.ts"
import { listQuery } from "./LibraryApi.ts"
import { Authorization, OnlyThemselves } from "./Authorization.ts"
import { BadRequest, NotFound } from "./Errors.ts"

export class MeApi extends HttpApiGroup.make("me")
  .add(
    // Webhooks and shares are for the person; agents can't send the library elsewhere.
    HttpApiEndpoint.get("webhooks", "/webhooks", { success: Schema.Array(Webhook) }),
    HttpApiEndpoint.post("createWebhook", "/webhooks", {
      payload: Schema.Struct({ url: Schema.String.check(Schema.isMaxLength(2000)) }),
      success: NewWebhook,
      error: BadRequest
    }),
    HttpApiEndpoint.delete("deleteWebhook", "/webhooks/:id", { params: { id: Schema.String }, error: NotFound }),
    HttpApiEndpoint.post("testWebhook", "/webhooks/:id/test", { params: { id: Schema.String }, success: Webhook, error: NotFound }),
    // Shared links publish part of the library, so only the person makes them, never an agent.
    HttpApiEndpoint.get("shares", "/shares", {
      query: { kind: Schema.optional(ShareKind), target: Schema.optional(Schema.String) },
      success: Schema.Array(Share)
    }),
    HttpApiEndpoint.post("createShare", "/shares", { payload: ShareInput, success: Share, error: [BadRequest, NotFound] }),
    HttpApiEndpoint.delete("deleteShare", "/shares/:id", { params: { id: Schema.String }, error: NotFound })
  )
  .middleware(OnlyThemselves)
  .add(
    HttpApiEndpoint.get("open", "/open", {
      query: { ...listQuery, limit: Schema.optional(Schema.Int) },
      success: Schema.Struct({ settings: UserSettingsData, folders: Schema.Array(Folder), tags: Schema.Array(TagSummary), items: Schema.NullOr(ItemPage) })
    }).annotate(OpenApi.Description, "What an app shows as it opens, in one request: your settings, folders and tags, and the first page of items. It takes what `/items` takes. `items` is `null` when the folder doesn't exist."),
    HttpApiEndpoint.get("settings", "/settings", { success: UserSettingsData }),
    HttpApiEndpoint.patch("updateSettings", "/settings", { payload: UserSettingsPatch, success: UserSettingsData }),
    HttpApiEndpoint.get("storage", "/storage", { success: StorageUsage })
  )
  .middleware(Authorization)
  .prefix("/api/v1/me")
{}
