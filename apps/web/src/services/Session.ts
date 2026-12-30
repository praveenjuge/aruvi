import { SessionInfo } from "@aruvi/api/SessionApi"
import { Effect, Schema } from "effect"
import { Query } from "effect/ui"
import { ApiClient, Keys } from "./ApiClient.ts"

/** Who's signed in. With the token of a link from an email, `linkFor` says whose it is, while it works. */
export class GetSession extends Query.Service<GetSession>()("aruvi/GetSession", {
  args: { link: Schema.NullOr(Schema.String) },
  success: SessionInfo,
  staleTime: "5 minutes",
  reactivityKeys: () => [Keys.session]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return ({ link }) =>
      api.session.get({ query: link === null ? {} : { link } }).pipe(Effect.orDie)
  }))
}
