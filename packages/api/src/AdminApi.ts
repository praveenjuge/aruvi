import { Schema, Struct } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { InstanceAi } from "./domain/AiSettings.ts"
import { User } from "./domain/User.ts"
import { Hosting } from "./domain/Hosting.ts"
import { Limits } from "./domain/Limits.ts"
import { Authorization } from "./Authorization.ts"
import { BadRequest, Forbidden, NotFound } from "./Errors.ts"

export const AdminSettings = Schema.Struct({
  version: Schema.String,
  automaticUpdates: Schema.NullOr(Schema.Struct({ on: Schema.Boolean, url: Schema.String }))
})

export const AdminUser = Schema.Struct({
  ...User.fields,
  createdAt: Schema.Finite,
  filesBytes: Schema.Finite,
  /** Their part of today's AI, in Cloudflare's own unit. */
  aiToday: Schema.Finite
})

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
    HttpApiEndpoint.get("ai", "/ai", { success: InstanceAi, error: Forbidden }),
    HttpApiEndpoint.patch("setAiJobs", "/ai/jobs", {
      payload: Schema.Struct({
        summaries: Schema.optional(Schema.Boolean),
        tags: Schema.optional(Schema.Boolean),
        captions: Schema.optional(Schema.Boolean),
        embeddings: Schema.optional(Schema.Boolean),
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
