import { Effect, FileSystem, Layer, Path, Schema } from "effect"
import { SecureRandom } from "effect/crypto"
import { Migrator, SqlClient } from "effect/sql"
import { AppConfig } from "./AppConfig.ts"
import { migrations } from "./migrations/index.ts"
import { afterMigrations, beforeMigrations, SqliteLive } from "./Platform.ts"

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

/** The SQLite connection tuned for its runtime and every migration applied. */
export const DatabaseLive = Layer.effectDiscard(Effect.gen(function*() {
  yield* beforeMigrations
  yield* migrate
  yield* afterMigrations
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
