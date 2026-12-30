import { Schema, Struct } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { InstanceAi } from "./domain/AiSettings.ts"
import { User } from "./domain/User.ts"
import { Hosting } from "./domain/Hosting.ts"
import { Limits } from "./domain/Limits.ts"
import { Authorization } from "./Authorization.ts"
import { BadRequest, Forbidden, NotFound } from "./Errors.ts"

export const AdminSettings = Schema.Struct({
  /** The version that's running. */
  version: Schema.String,
  /** Whether new releases arrive by themselves, and the page on GitHub for that. Nothing unless Cloudflare built this from GitHub. */
  automaticUpdates: Schema.NullOr(Schema.Struct({ on: Schema.Boolean, url: Schema.String }))
})

export const AdminUser = Schema.Struct({
  ...User.fields,
  createdAt: Schema.Finite,
  /** What their files take in the bucket, in bytes, as last heard. */
  filesBytes: Schema.Finite,
  /** Their part of today's AI, in Cloudflare's own unit. */
  aiToday: Schema.Finite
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
    HttpApiEndpoint.get("hosting", "/hosting", { success: Hosting, error: Forbidden }),
    HttpApiEndpoint.patch("updateHosting", "/hosting", { payload: Schema.Struct({ paid: Schema.Boolean }), success: Hosting, error: Forbidden }),
    HttpApiEndpoint.get("limits", "/limits", { success: Limits, error: Forbidden }),
    HttpApiEndpoint.patch("setLimits", "/limits", {
      payload: Limits.mapFields(Struct.map(Schema.optionalKey)),
      success: Limits,
      error: Forbidden
    }),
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
    HttpApiEndpoint.patch("setAiJobs", "/ai/jobs", {
      payload: Schema.Struct({
        summaries: Schema.optional(Schema.Boolean),
        tags: Schema.optional(Schema.Boolean),
        captions: Schema.optional(Schema.Boolean),
        embeddings: Schema.optional(Schema.Boolean),
        /** Switches AI on or off as a whole. */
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
