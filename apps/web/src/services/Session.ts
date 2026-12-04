import { SessionInfo } from "@aruvi/core/api/SessionApi"
import { Effect } from "effect"
import { Query } from "effect/ui"
import { ApiClient, Keys } from "./ApiClient.ts"

export class GetSession extends Query.Service<GetSession>()("aruvi/GetSession", {
  success: SessionInfo,
  staleTime: "5 minutes",
  reactivityKeys: () => [Keys.session]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.session.get().pipe(Effect.orDie)
  }))
}
