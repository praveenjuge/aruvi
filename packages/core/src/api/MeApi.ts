import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { UserSettingsData, UserSettingsPatch } from "../domain/UserSettings.ts"
import { Authorization } from "./Authorization.ts"

export class MeApi extends HttpApiGroup.make("me")
  .add(
    HttpApiEndpoint.get("settings", "/settings", { success: UserSettingsData }),
    HttpApiEndpoint.patch("updateSettings", "/settings", { payload: UserSettingsPatch, success: UserSettingsData })
  )
  .middleware(Authorization)
  .prefix("/api/v1/me")
{}
