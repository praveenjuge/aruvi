import { Context, Effect, Layer, Redacted } from "effect"
import { SecureRandom } from "effect/crypto"
import { Base64Url } from "effect/encoding"
import { secretStoreLayer } from "./Platform.ts"
import { SecretStore } from "./SecretStore.ts"

/** The install's secret, created on first run. It signs sessions and locks two-step secrets. */
export class Secrets extends Context.Service<Secrets, {
  readonly installSecret: Redacted.Redacted<string>
}>()("aruvi/Secrets") {
  static readonly layer = Layer.effect(
    Secrets,
    Effect.gen(function*() {
      const random = yield* SecureRandom.SecureRandom
      const secret = yield* (yield* SecretStore).getOrCreate(Effect.map(random.randomBytes(48), Base64Url.encode))
      return Secrets.of({ installSecret: Redacted.make(secret) })
    })
  ).pipe(Layer.provide(secretStoreLayer))
}
