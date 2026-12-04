import { SessionInfo } from "@aruvi/core/api/SessionApi"
import { Effect } from "effect"
import { Query } from "effect/ui"
import { ApiClient } from "./ApiClient.ts"

/** Signing in or out invalidates this tag. */
export const SessionTag = Query.Tag("session")

export class GetSession extends Query.Service<GetSession>()("aruvi/GetSession", {
  success: SessionInfo,
  staleTime: "5 minutes",
  tags: [SessionTag]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.session.get().pipe(Effect.orDie)
  }))
}
