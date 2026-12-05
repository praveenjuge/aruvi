import { DateTime, Effect, Schema } from "effect"
import { Query } from "effect/ui"
import { AuthClient } from "./AuthClient.ts"

const Passkey = Schema.Struct({
  id: Schema.String,
  name: Schema.NullOr(Schema.String),
  createdAt: Schema.Finite
})
type Passkey = typeof Passkey.Type

export class ListPasskeys extends Query.Service<ListPasskeys>()("aruvi/ListPasskeys", {
  success: Schema.Array(Passkey),
  staleTime: "5 minutes",
  reactivityKeys: () => ["passkeys"]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    return () =>
      Effect.promise(() => auth.client.passkey.listUserPasskeys()).pipe(
        Effect.map(({ data }) =>
          (data ?? []).map((key) => ({
            id: key.id,
            name: key.name ?? null,
            createdAt: DateTime.toEpochMillis(DateTime.makeUnsafe(key.createdAt))
          }))
        )
      )
  }))
}
