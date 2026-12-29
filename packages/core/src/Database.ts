import { Effect, Layer, Schema } from "effect"
import { SecureRandom } from "effect/crypto"
import { Migrator, SqlClient } from "effect/sql"
import { AppConfig } from "./AppConfig.ts"
import { migrations } from "./migrations/index.ts"
import { afterMigrations, beforeMigrations, SqliteLive } from "./Platform.ts"

/** The SQLite connection alone, for a command that reads the database next to a running server. */
export const ClientLayer = Layer.unwrap(Effect.map(AppConfig, (config) => SqliteLive(config.databasePath)))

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
