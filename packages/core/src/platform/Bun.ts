import { BunDns, BunFileSystem, BunHttpServer, BunPath, BunRuntime, BunServices } from "@effect/platform-bun"
import { SqliteClient } from "@effect/sql-sqlite-bun"
import { Effect, FileSystem, Layer, Path, type PlatformError, Redacted, Schedule, Stream } from "effect"
import { SqlClient, type SqlError } from "effect/sql"
import { Aead, Digest, Kdf, Mac, SecureRandom } from "effect/crypto"
import { S3, S3Error } from "../files/S3.ts"
import { SecretStore } from "../SecretStore.ts"

/** Aruvi on Bun: one process with a data directory. */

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
      putStream: (key, bytes, _size, mimeType) =>
        Stream.mkUint8Array(bytes).pipe(
          Effect.mapError(fail),
          Effect.flatMap((all) => Effect.tryPromise({ try: () => client.file(key).write(all, { type: mimeType }), catch: fail })),
          Effect.asVoid
        ),
      stream: (key) => Effect.succeed(Stream.fromReadableStream({ evaluate: () => client.file(key).stream(), onError: fail })),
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

/** The SQLite connection for a database file, whose folder is made if it's missing, or for `:memory:`. */
export const SqliteLive = (filename: string): Layer.Layer<SqlClient.SqlClient, SqlError.SqlError | PlatformError.PlatformError> =>
  Layer.unwrap(Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    if (filename !== ":memory:") yield* fs.makeDirectory(path.dirname(filename), { recursive: true, mode: 0o700 })
    return SqliteClient.layer({ filename })
  })).pipe(Layer.provide([BunFileSystem.layer, BunPath.layer]))

/** SQLite can write a copy of itself to disk, for backups. */
export const canCopyDatabase = true

/** How long a deleted item's file stays, in ms. */
export const KEEP_DELETED_FILES = 0

/**
 * The client already turns on WAL and a busy timeout. These give the one
 * long-lived connection a 64 MB page cache, memory for temporary sorts and
 * memory-mapped reads.
 */
export const beforeMigrations = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`PRAGMA foreign_keys = ON`
  yield* sql`PRAGMA synchronous = NORMAL`
  yield* sql`PRAGMA cache_size = -65536`
  yield* sql`PRAGMA temp_store = MEMORY`
  yield* sql`PRAGMA mmap_size = 268435456`
})

/**
 * Keeps the query planner's statistics fresh, as SQLite suggests for a
 * long-lived connection: once when it opens, every few hours, and on shutdown.
 * A failure only costs a slower plan, so it's logged and skipped.
 */
export const afterMigrations = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const run = (statement: Effect.Effect<unknown, SqlError.SqlError>) =>
    statement.pipe(Effect.asVoid, Effect.catchCause((cause) => Effect.logWarning("SQLite couldn't optimize.", cause)))
  yield* run(sql`PRAGMA optimize = 0x10002`)
  yield* run(sql`PRAGMA optimize`).pipe(Effect.repeat(Schedule.spaced("6 hours")), Effect.delay("6 hours"), Effect.forkScoped)
  yield* Effect.addFinalizer(() => run(sql`PRAGMA optimize`))
})

/** The install's secret lives in the data directory. */
export const secretStoreLayer = SecretStore.layerDisk

/** An HTTP server listening on a port, with the file responses and ETags handlers need. */
export const HttpServerLive = (options: { readonly port: number; readonly hostname: string }) => BunHttpServer.layer(options)

/** File responses, ETags and the rest a router needs, without listening on a port. */
export const HttpServicesLive = BunHttpServer.layerHttpServices

/** What a command-line program needs: files, paths, standard IO, the terminal and child processes. */
export const CliServicesLive = BunServices.layer

/** Runs a program as the process's main entry, ending it on errors and signals. */
export const runMain = BunRuntime.runMain
