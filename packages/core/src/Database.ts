import { Effect, Layer, Schema } from "effect"
import { SecureRandom } from "effect/crypto"
import { Migrator, SqlClient } from "effect/sql"
import { accountsMigrations } from "./migrations/accounts.ts"
import { libraryMigrations } from "./migrations/library.ts"
import { SqliteLive } from "./Platform.ts"

const databaseWith = (migrations: Parameters<typeof Migrator.fromRecord>[0]) =>
  Layer.effectDiscard(Migrator.make({})({ loader: Migrator.fromRecord(migrations) })).pipe(Layer.provideMerge(SqliteLive))

export const LibraryDatabase = databaseWith(libraryMigrations)
export const AccountsDatabase = databaseWith(accountsMigrations)

export const decodeRows = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) => {
  const decode = Schema.decodeUnknownEffect(Schema.Array(schema))
  return (rows: ReadonlyArray<unknown>) => Effect.orDie(decode(rows))
}

/**
 * `column IN (values)` with the whole list in one parameter, so a list can be
 * any length. SQLite on Cloudflare takes at most 100 parameters in a statement.
 */
export const inList = (sql: SqlClient.SqlClient, column: string, values: ReadonlyArray<string | number>) =>
  sql`${sql(column)} IN (SELECT value FROM json_each(${JSON.stringify(values)}))`

export const newId = () => SecureRandom.uuidV7Unsafe()
