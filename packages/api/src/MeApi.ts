import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Share, ShareInput, ShareKind } from "./domain/Feed.ts"
import { NewWebhook, Webhook } from "./domain/Access.ts"
import { StorageUsage } from "./domain/Storage.ts"
import { UserSettingsData, UserSettingsPatch } from "./domain/UserSettings.ts"
import { Authorization } from "./Authorization.ts"
import { BadRequest, Forbidden, NotFound } from "./Errors.ts"

/** What a person sets for their own library, and who may see parts of it. */
export class MeApi extends HttpApiGroup.make("me")
  .add(
    HttpApiEndpoint.get("settings", "/settings", { success: UserSettingsData }),
    HttpApiEndpoint.patch("updateSettings", "/settings", { payload: UserSettingsPatch, success: UserSettingsData }),
    HttpApiEndpoint.get("storage", "/storage", { success: StorageUsage }),
    // Webhooks and shares are for the person; agents can't send the library elsewhere.
    HttpApiEndpoint.get("webhooks", "/webhooks", { success: Schema.Array(Webhook), error: Forbidden }),
    HttpApiEndpoint.post("createWebhook", "/webhooks", {
      payload: Schema.Struct({ url: Schema.String.check(Schema.isMaxLength(2000)) }),
      success: NewWebhook,
      error: [BadRequest, Forbidden]
    }),
    HttpApiEndpoint.delete("deleteWebhook", "/webhooks/:id", { params: { id: Schema.String }, error: [NotFound, Forbidden] }),
    HttpApiEndpoint.post("testWebhook", "/webhooks/:id/test", { params: { id: Schema.String }, success: Webhook, error: [NotFound, Forbidden] }),
    // Shared links publish part of the library, so only the person makes them, never an agent.
    HttpApiEndpoint.get("shares", "/shares", {
      query: { kind: Schema.optional(ShareKind), target: Schema.optional(Schema.String) },
      success: Schema.Array(Share),
      error: Forbidden
    }),
    HttpApiEndpoint.post("createShare", "/shares", { payload: ShareInput, success: Share, error: [BadRequest, NotFound, Forbidden] }),
    HttpApiEndpoint.delete("deleteShare", "/shares/:id", { params: { id: Schema.String }, error: [NotFound, Forbidden] })
  )
  .middleware(Authorization)
  .prefix("/api/v1/me")
{}
