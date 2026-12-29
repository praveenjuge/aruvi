import { Context, Effect, Layer, Redacted, Result } from "effect"
import { Aead, Kdf, SecureRandom } from "effect/crypto"
import { Base64Url } from "effect/encoding"
import { secretStoreLayer } from "./Platform.ts"
import { SecretStore } from "./SecretStore.ts"

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const tagLength = 16

const concat = (a: Uint8Array, b: Uint8Array) => {
  const out = new Uint8Array(a.length + b.length)
  out.set(a)
  out.set(b, a.length)
  return out
}

/**
 * The install's secret, created on first run so no
 * environment variable is needed. It signs sessions and encrypts stored API keys.
 */
export class Secrets extends Context.Service<Secrets, {
  readonly installSecret: Redacted.Redacted<string>
  /** Encrypts a value with AES-256-GCM. The result is `v1.<iv>.<tag>.<data>` in base64url. */
  readonly seal: (value: string) => Effect.Effect<string>
  /** The sealed value, or undefined when it can't be read with this install's secret. */
  readonly open: (sealed: string) => Effect.Effect<string | undefined>
}>()("aruvi/Secrets") {
  static readonly layer = Layer.effect(
    Secrets,
    Effect.gen(function*() {
      const random = yield* SecureRandom.SecureRandom
      const kdf = yield* Kdf.Kdf
      const aead = yield* Aead.Aead

      const secret = yield* (yield* SecretStore).getOrCreate(Effect.map(random.randomBytes(48), Base64Url.encode))

      const keyBytes = yield* kdf.derive(Kdf.hkdfSha256, encoder.encode(secret), {
        salt: encoder.encode("aruvi"),
        info: encoder.encode("api-keys"),
        length: 32
      })
      const key = yield* Aead.key(Aead.aes256Gcm, keyBytes)

      const seal = Effect.fnUntraced(function*(value: string) {
        const nonce = yield* random.randomBytes(12)
        const sealed = yield* aead.encrypt(key, encoder.encode(value), { nonce }).pipe(Effect.orDie)
        const data = sealed.subarray(0, sealed.length - tagLength)
        const tag = sealed.subarray(sealed.length - tagLength)
        return ["v1", ...[nonce, tag, data].map((part) => Base64Url.encode(part))].join(".")
      })

      const open = (sealed: string) => {
        const [version, ...parts] = sealed.split(".")
        const decoded = parts.map((part) => Base64Url.decode(part))
        if (version !== "v1" || decoded.length !== 3 || !decoded.every(Result.isSuccess)) return Effect.undefined
        const [nonce, tag, data] = decoded.map((part) => part.success) as [Uint8Array, Uint8Array, Uint8Array]
        return aead.decrypt(key, concat(data, tag), { nonce }).pipe(
          Effect.map((bytes): string | undefined => decoder.decode(bytes)),
          Effect.orElseSucceed(() => undefined)
        )
      }

      return Secrets.of({ installSecret: Redacted.make(secret), seal, open })
    }).pipe(Effect.orDie)
  ).pipe(Layer.provide(secretStoreLayer))
}
