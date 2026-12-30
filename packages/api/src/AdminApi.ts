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
  /** Whether they've chosen a password yet. Until then nobody can sign in as them. */
  joined: Schema.Boolean,
  /** What their files take in the bucket, in bytes, as last heard. */
  filesBytes: Schema.Finite,
  /** Their part of today's AI, in Cloudflare's own unit. */
  aiToday: Schema.Finite
})

/** A link that lets one person choose their password, once: their first, or a new one. It shows only in the answer that made it. */
export const PersonalLink = Schema.Struct({
  email: Schema.String,
  url: Schema.String,
  expiresAt: Schema.Finite
})
export type PersonalLink = typeof PersonalLink.Type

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
    // Gives someone an account, which is theirs once they choose a password with the link.
    HttpApiEndpoint.post("addUser", "/users", {
      payload: Schema.Struct({ email: Schema.String }),
      success: PersonalLink,
      error: [Forbidden, BadRequest]
    }),
    // For someone who forgot their password, or whose first link ran out. Earlier links stop working.
    HttpApiEndpoint.post("createLink", "/users/:id/link", {
      params: { id: Schema.String },
      success: PersonalLink,
      error: [Forbidden, BadRequest, NotFound]
    }),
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
