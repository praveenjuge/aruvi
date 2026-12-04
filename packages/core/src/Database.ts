import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-bun"
import { Database as BunDatabase } from "bun:sqlite"
import { Context, Effect, FileSystem, Layer, Path, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { AppConfig } from "./AppConfig.ts"
import { embedded } from "./Embedded.ts"
import { migrations } from "./migrations/index.ts"

const homebrewSqlite = [
  "/opt/homebrew/opt/sqlite/lib/libsqlite3.dylib",
  "/usr/local/opt/sqlite/lib/libsqlite3.dylib"
]

let sqlitePrepared = false

/**
 * macOS ships a system SQLite that refuses extensions, so Bun must be pointed
 * at Homebrew's build before the first database opens. Linux builds of Bun
 * load extensions as they are.
 */
const prepareSqlite = Effect.gen(function*() {
  if (sqlitePrepared || process.platform !== "darwin") return
  sqlitePrepared = true
  const fs = yield* FileSystem.FileSystem
  for (const path of homebrewSqlite) {
    if (yield* fs.exists(path)) return BunDatabase.setCustomSQLite(path)
  }
})

/**
 * Finds the sqlite-vec extension. In development it comes from the npm
 * package. The compiled binary embeds it, and SQLite can only load a real
 * file, so it is written once into the data directory.
 */
const resolveVecPath = Effect.fnUntraced(function*(dataDir: string) {
  if (embedded.vecLibrary !== undefined) {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    // SQLite derives the init symbol from the file name, so it must stay `vec0`.
    const target = path.join(dataDir, "lib", `vec0${path.extname(embedded.vecLibrary)}`)
    const bytes = Buffer.from(yield* fs.readFile(embedded.vecLibrary))
    const current = (yield* fs.exists(target)) ? yield* fs.readFile(target) : undefined
    if (current === undefined || !bytes.equals(current)) {
      yield* fs.makeDirectory(path.dirname(target), { recursive: true })
      yield* fs.writeFile(target, bytes)
    }
    return target
  }
  const { getLoadablePath } = yield* Effect.promise(() => import("sqlite-vec"))
  return getLoadablePath()
})

/** Whether semantic search can run on this install. */
export class VectorSupport extends Context.Service<VectorSupport, {
  readonly available: boolean
}>()("aruvi/VectorSupport") {}

const pragmas = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`PRAGMA foreign_keys = ON`
  yield* sql`PRAGMA synchronous = NORMAL`
})

const loadVec = Effect.gen(function*() {
  const config = yield* AppConfig
  const client = yield* SqliteClient.SqliteClient
  const available = yield* resolveVecPath(config.dataDir).pipe(
    Effect.flatMap((path) => client.loadExtension(path)),
    Effect.as(true),
    Effect.catchCause((cause) =>
      Effect.logWarning("Semantic search is off: the sqlite-vec extension could not be loaded.", cause).pipe(
        Effect.as(false)
      )
    )
  )
  return VectorSupport.of({ available })
})

const ClientLayer = Layer.unwrap(Effect.gen(function*() {
  const config = yield* AppConfig
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  yield* prepareSqlite
  if (config.databasePath !== ":memory:") {
    yield* fs.makeDirectory(path.dirname(config.databasePath), { recursive: true })
  }
  return SqliteClient.layer({ filename: config.databasePath })
}))

const MigrationsLayer = SqliteMigrator.layer({
  loader: SqliteMigrator.fromRecord(migrations)
})

/**
 * The SQLite connection with pragmas set, sqlite-vec loaded when possible and
 * every migration applied.
 */
export const DatabaseLive = Layer.mergeAll(
  MigrationsLayer,
  Layer.effect(VectorSupport, loadVec),
  Layer.effectDiscard(pragmas)
).pipe(
  Layer.provideMerge(ClientLayer)
)

/** Checks query rows against a schema. A row that doesn't match is a bug, so it dies. */
export const decodeRows = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) => {
  const decode = Schema.decodeUnknownEffect(Schema.Array(schema))
  return (rows: ReadonlyArray<unknown>) => Effect.orDie(decode(rows))
}

/** Generates a sortable unique id. */
export const newId = () => Bun.randomUUIDv7()
