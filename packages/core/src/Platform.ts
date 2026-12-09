import { BunDns, BunFileSystem, BunHttpServer, BunPath, BunRuntime, BunServices } from "@effect/platform-bun"
import { SqliteClient } from "@effect/sql-sqlite-bun"
import { Effect, Layer, Redacted, Stream } from "effect"
import type { SqlClient, SqlError } from "effect/sql"
import { Aead, Digest, Kdf, Mac, SecureRandom } from "effect/crypto"
import { S3, S3Error } from "./files/S3.ts"

/**
 * The one module that picks Aruvi's runtime. Everything else talks to Effect
 * services, so moving to Node means swapping the Bun layers here for their
 * `@effect/platform-node` and `@effect/sql-sqlite-node` twins, and `S3` for
 * another client.
 */

/** S3-compatible buckets through Bun's built-in client. */
const S3Live = Layer.succeed(S3, S3.of({
  bucket: (config) => {
    const client = new Bun.S3Client({
      bucket: config.bucket,
      accessKeyId: config.accessKeyId,
      secretAccessKey: Redacted.value(config.secretAccessKey),
      ...(config.endpoint === undefined ? {} : { endpoint: config.endpoint }),
      ...(config.region === undefined ? {} : { region: config.region })
    })
    const fail = (cause: unknown) => new S3Error({ cause })
    return {
      put: (key, bytes, mimeType) =>
        Effect.tryPromise({ try: () => client.file(key).write(bytes, { type: mimeType }), catch: fail }).pipe(Effect.asVoid),
      stream: (key) => Stream.fromReadableStream({ evaluate: () => client.file(key).stream(), onError: fail }),
      remove: (key) => Effect.tryPromise({ try: () => client.file(key).delete(), catch: fail })
    }
  }
}))

/** The file system, paths, DNS, S3 and Web Crypto that Aruvi's services run on. */
export const PlatformLive = Layer.mergeAll(
  BunFileSystem.layer,
  BunPath.layer,
  // oxlint-disable-next-line effecttsgo/experimental-api-usage -- for SafeFetch; see its checkHost
  BunDns.layer,
  S3Live,
  Digest.layerWebCrypto,
  Kdf.layerWebCrypto,
  Aead.layerWebCrypto,
  Mac.layerWebCrypto
).pipe(Layer.provideMerge(SecureRandom.layerWebCrypto))

/** The SQLite connection for a database file, or `:memory:`. */
export const SqliteLive = (filename: string): Layer.Layer<SqlClient.SqlClient, SqlError.SqlError> => SqliteClient.layer({ filename })

/** An HTTP server listening on a port, with the file responses and ETags handlers need. */
export const HttpServerLive = (options: { readonly port: number; readonly hostname: string }) => BunHttpServer.layer(options)

/** File responses, ETags and the rest a router needs, without listening on a port. */
export const HttpServicesLive = BunHttpServer.layerHttpServices

/** What a command-line program needs: files, paths, standard IO, the terminal and child processes. */
export const CliServicesLive = BunServices.layer

/** Runs a program as the process's main entry, ending it on errors and signals. */
export const runMain = BunRuntime.runMain
