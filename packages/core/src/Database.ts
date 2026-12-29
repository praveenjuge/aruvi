import { Effect, FileSystem, Layer, Path, Schedule, Schema } from "effect"
import { SecureRandom } from "effect/crypto"
import { Migrator, SqlClient, type SqlError } from "effect/sql"
import { AppConfig } from "./AppConfig.ts"
import { migrations } from "./migrations/index.ts"
import { SqliteLive } from "./Platform.ts"

/**
 * The client already turns on WAL and a busy timeout. These give the one
 * long-lived connection a 64 MB page cache, memory for temporary sorts and
 * memory-mapped reads.
 */
const pragmas = Effect.gen(function*() {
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
const optimize = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const run = (statement: Effect.Effect<unknown, SqlError.SqlError>) =>
    statement.pipe(Effect.asVoid, Effect.catchCause((cause) => Effect.logWarning("SQLite couldn't optimize.", cause)))
  yield* run(sql`PRAGMA optimize = 0x10002`)
  yield* run(sql`PRAGMA optimize`).pipe(Effect.repeat(Schedule.spaced("6 hours")), Effect.delay("6 hours"), Effect.forkScoped)
  yield* Effect.addFinalizer(() => run(sql`PRAGMA optimize`))
})

/** The SQLite connection alone, for a command that reads the database next to a running server. */
export const ClientLayer = Layer.unwrap(Effect.gen(function*() {
  const config = yield* AppConfig
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  if (config.databasePath !== ":memory:") {
    yield* fs.makeDirectory(path.dirname(config.databasePath), { recursive: true, mode: 0o700 })
  }
  return SqliteLive(config.databasePath)
}))

const migrate = Migrator.make({})({
  loader: Migrator.fromRecord(migrations)
})

/** The SQLite connection with pragmas set and every migration applied. */
export const DatabaseLive = Layer.effectDiscard(Effect.gen(function*() {
  yield* pragmas
  yield* migrate
  yield* optimize
})).pipe(
  Layer.provideMerge(ClientLayer)
)

/** Checks query rows against a schema. A row that doesn't match is a bug, so it dies. */
export const decodeRows = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) => {
  const decode = Schema.decodeUnknownEffect(Schema.Array(schema))
  return (rows: ReadonlyArray<unknown>) => Effect.orDie(decode(rows))
}

/**
 * `column IN (values)` with the whole list in one parameter, so a list can be
 * any length. SQLite on Cloudflare takes at most 100 parameters in a statement.
 */
export const inList = (sql: SqlClient.SqlClient, column: string, values: ReadonlyArray<string>) =>
  sql`${sql(column)} IN (SELECT value FROM json_each(${JSON.stringify(values)}))`

/** Generates a sortable unique id. */
export const newId = () => SecureRandom.uuidV7Unsafe()
