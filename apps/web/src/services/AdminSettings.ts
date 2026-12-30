import { AdminSettings } from "@aruvi/api/AdminApi"
import { Effect } from "effect"
import { Query } from "effect/ui"
import { ApiClient } from "./ApiClient.ts"

/** The version that's running, and whether updates install by themselves. */
export class GetAdminSettings extends Query.Service<GetAdminSettings>()("aruvi/GetAdminSettings", {
  success: AdminSettings,
  staleTime: "1 minute",
  reactivityKeys: () => ["admin"]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.admin.settings().pipe(Effect.orDie)
  }))
}
