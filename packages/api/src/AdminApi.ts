import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { AiSetupInput, InstanceAi } from "./domain/AiSettings.ts"
import { User } from "./domain/User.ts"
import { Hosting, RestoreTo } from "./domain/Hosting.ts"
import { InstanceSettingsData } from "./domain/InstanceSettings.ts"
import { Authorization } from "./Authorization.ts"
import { BadRequest, Forbidden, NotFound } from "./Errors.ts"

export const AdminSettings = Schema.Struct({
  ...InstanceSettingsData.fields,
  /** A newer release, once the update check found one. */
  update: Schema.NullOr(Schema.Struct({ version: Schema.String, url: Schema.String })),
  /** The version that's running. */
  version: Schema.String,
  /** Whether new releases arrive by themselves, and the page on GitHub for that. Nothing unless Cloudflare built this from GitHub. */
  automaticUpdates: Schema.NullOr(Schema.Struct({ on: Schema.Boolean, url: Schema.String }))
})

export const AdminUser = Schema.Struct({
  ...User.fields,
  createdAt: Schema.Finite
})

export const Invite = Schema.Struct({
  id: Schema.String,
  createdAt: Schema.Finite,
  expiresAt: Schema.Finite
})
export type Invite = typeof Invite.Type

export class AdminApi extends HttpApiGroup.make("admin")
  .add(
    HttpApiEndpoint.get("settings", "/settings", { success: AdminSettings, error: Forbidden }),
    HttpApiEndpoint.patch("updateSettings", "/settings", {
      payload: Schema.Struct({
        allowPrivateNetworkFetch: Schema.optional(Schema.Boolean),
        updateCheck: Schema.optional(Schema.Boolean)
      }),
      success: AdminSettings,
      error: Forbidden
    }),
    // Nothing when Aruvi isn't on Cloudflare.
    HttpApiEndpoint.get("hosting", "/hosting", { success: Schema.NullOr(Hosting), error: Forbidden }),
    HttpApiEndpoint.patch("updateHosting", "/hosting", { payload: Schema.Struct({ paid: Schema.Boolean }), success: Schema.NullOr(Hosting), error: [Forbidden, BadRequest] }),
    // Aruvi starts again right after it answers.
    HttpApiEndpoint.post("goBack", "/hosting/go-back", { payload: Schema.Struct({ to: RestoreTo }), error: [Forbidden, BadRequest] }),
    HttpApiEndpoint.get("users", "/users", { success: Schema.Array(AdminUser), error: Forbidden }),
    HttpApiEndpoint.delete("deleteUser", "/users/:id", { params: { id: Schema.String }, error: [Forbidden, BadRequest, NotFound] }),
    // Someone who forgot their password chooses a new one with this link, once. It shows only here.
    HttpApiEndpoint.post("createResetLink", "/users/:id/reset-link", {
      params: { id: Schema.String },
      success: Schema.Struct({ url: Schema.String }),
      error: [Forbidden, BadRequest, NotFound]
    }),
    HttpApiEndpoint.get("invites", "/invites", { success: Schema.Array(Invite), error: Forbidden }),
    // The link shows only here, once.
    HttpApiEndpoint.post("createInvite", "/invites", { success: Schema.Struct({ invite: Invite, url: Schema.String }), error: Forbidden }),
    HttpApiEndpoint.delete("revokeInvite", "/invites/:id", { params: { id: Schema.String }, error: [Forbidden, NotFound] }),
    HttpApiEndpoint.get("ai", "/ai", { success: InstanceAi, error: Forbidden }),
    HttpApiEndpoint.put("setAi", "/ai", { payload: AiSetupInput, success: InstanceAi, error: [Forbidden, BadRequest] }),
    HttpApiEndpoint.delete("clearAi", "/ai", { success: InstanceAi, error: Forbidden }),
    HttpApiEndpoint.patch("setAiJobs", "/ai/jobs", {
      payload: Schema.Struct({
        summaries: Schema.optional(Schema.Boolean),
        tags: Schema.optional(Schema.Boolean),
        captions: Schema.optional(Schema.Boolean),
        embeddings: Schema.optional(Schema.Boolean),
        /** Switches Cloudflare's own AI on or off as a whole. Does nothing where it isn't there. */
        enabled: Schema.optional(Schema.Boolean)
      }),
      success: InstanceAi,
      error: Forbidden
    }),
    HttpApiEndpoint.post("backfillAi", "/ai/backfill", { success: InstanceAi, error: Forbidden })
  )
  .middleware(Authorization)
  .prefix("/api/v1/admin")
{}
