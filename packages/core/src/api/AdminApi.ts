import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { User } from "../domain/User.ts"
import { InstanceSettingsData } from "../domain/InstanceSettings.ts"
import { Authorization } from "./Authorization.ts"
import { Forbidden } from "./Errors.ts"

export const AdminSettings = Schema.Struct({
  ...InstanceSettingsData.fields,
  signupForcedOff: Schema.Boolean
})

export const AdminUser = Schema.Struct({
  ...User.fields,
  createdAt: Schema.Number
})

export class AdminApi extends HttpApiGroup.make("admin")
  .add(
    HttpApiEndpoint.get("settings", "/settings", { success: AdminSettings, error: Forbidden }),
    HttpApiEndpoint.patch("updateSettings", "/settings", {
      payload: Schema.Struct({
        signupEnabled: Schema.optional(Schema.Boolean),
        allowPrivateNetworkFetch: Schema.optional(Schema.Boolean)
      }),
      success: AdminSettings,
      error: Forbidden
    }),
    HttpApiEndpoint.get("users", "/users", { success: Schema.Array(AdminUser), error: Forbidden })
  )
  .middleware(Authorization)
  .prefix("/api/v1/admin")
{}
