import { SessionInfo } from "@aruvi/api/SessionApi"
import { Effect, Schema } from "effect"
import { Query } from "effect/ui"
import { ApiClient, Keys } from "./ApiClient.ts"

/** Who's signed in. With an invite link's token, `signupOpen` says whether the link still works, and `resetFor` does for a reset link's. */
export class GetSession extends Query.Service<GetSession>()("aruvi/GetSession", {
  args: { invite: Schema.NullOr(Schema.String), reset: Schema.NullOr(Schema.String) },
  success: SessionInfo,
  staleTime: "5 minutes",
  reactivityKeys: () => [Keys.session]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return ({ invite, reset }) =>
      api.session.get({ query: { ...(invite === null ? {} : { invite }), ...(reset === null ? {} : { reset }) } }).pipe(Effect.orDie)
  }))
}
