import type { DurableObjectStorage } from "@cloudflare/workers-types"
import { SqliteClient } from "@effect/sql-sqlite-do"
import { Context, Effect, FileSystem, Layer, Path } from "effect"
import { Aead, Digest, Kdf, Mac, SecureRandom } from "effect/crypto"
import { Etag, HttpPlatform } from "effect/http"
import { Dns, NetAddress } from "effect/net"
import type { SqlClient } from "effect/sql"
import { S3 } from "../files/S3.ts"
import { SecretStore } from "../SecretStore.ts"

/** Aruvi on Cloudflare: one Durable Object, which holds the database. */

/** The storage of the Durable Object that Aruvi runs in, which the Worker provides. */
export const DurableStorage = Context.Reference<DurableObjectStorage>("aruvi/DurableStorage", {
  defaultValue: () => {
    throw new Error("Aruvi's Durable Object didn't provide its storage.")
  }
})

/**
 * A Worker's requests only ever reach the public internet, so there's no
 * private network to protect and no need to spend a request on DNS. This
 * answers every name with one public address; `fetch` finds the real one.
 */
// oxlint-disable-next-line effecttsgo/experimental-api-usage -- for SafeFetch; see its checkHost
const PublicDns = Layer.succeed(Dns.Dns, Dns.make({ lookup: () => Effect.succeed([NetAddress.ipFromStringUnsafe("1.1.1.1")]) }))

/** The paths, DNS and Web Crypto that Aruvi's services run on. There is no disk. */
export const PlatformLive = Layer.mergeAll(
  FileSystem.layerNoop({}),
  Path.layer,
  PublicDns,
  Layer.succeed(S3, S3.of({ bucket: () => { throw new Error("S3 isn't available on Cloudflare.") } })),
  Digest.layerWebCrypto,
  Kdf.layerWebCrypto,
  Aead.layerWebCrypto,
  Mac.layerWebCrypto
).pipe(Layer.provideMerge(SecureRandom.layerWebCrypto))

/** The Durable Object's own SQLite database. It has no file, so it takes no name. */
// oxlint-disable-next-line effecttsgo/lazy-effect -- called with a file name, as on Bun
export const SqliteLive = (): Layer.Layer<SqlClient.SqlClient> =>
  Layer.unwrap(Effect.map(DurableStorage, (storage) => SqliteClient.layer({ storage })))

/** Cloudflare tunes SQLite itself and refuses pragmas that would change it. */
export const beforeMigrations = Effect.void
export const afterMigrations = Effect.void

/** The install's secret lives in the Durable Object's key-value storage, beside the database. */
export const secretStoreLayer = Layer.effect(
  SecretStore,
  Effect.gen(function*() {
    const storage = yield* DurableStorage
    const key = "install-secret"
    return SecretStore.of({
      getOrCreate: (create) =>
        Effect.gen(function*() {
          const stored = yield* Effect.promise(() => storage.get<string>(key))
          if (stored !== undefined) return stored
          const created = yield* create
          yield* Effect.promise(() => storage.put(key, created))
          return created
        })
    })
  })
)

/** File responses, ETags and the rest a router needs. */
export const HttpServicesLive = Layer.mergeAll(HttpPlatform.layer, Etag.layerWeak).pipe(
  Layer.provideMerge(Layer.mergeAll(FileSystem.layerNoop({}), Path.layer))
)
