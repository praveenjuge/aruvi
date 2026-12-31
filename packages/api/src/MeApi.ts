import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Share, ShareInput, ShareKind } from "./domain/Feed.ts"
import { NewWebhook, Webhook } from "./domain/Access.ts"
import { StorageUsage } from "./domain/Storage.ts"
import { UserSettingsData, UserSettingsPatch } from "./domain/UserSettings.ts"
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
    HttpApiEndpoint.get("settings", "/settings", { success: UserSettingsData }),
    HttpApiEndpoint.patch("updateSettings", "/settings", { payload: UserSettingsPatch, success: UserSettingsData }),
    HttpApiEndpoint.get("storage", "/storage", { success: StorageUsage })
  )
  .middleware(Authorization)
  .prefix("/api/v1/me")
{}
