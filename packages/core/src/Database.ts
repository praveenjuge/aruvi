import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-bun"
import { Database as BunDatabase } from "bun:sqlite"
import { Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import * as NodeFs from "node:fs"
import * as NodePath from "node:path"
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
export const prepareSqlite = () => {
  if (sqlitePrepared) return
  sqlitePrepared = true
  if (process.platform !== "darwin") return
  const found = homebrewSqlite.find((path) => NodeFs.existsSync(path))
  if (found !== undefined) BunDatabase.setCustomSQLite(found)
}

/**
 * Finds the sqlite-vec extension. In development it comes from the npm
 * package. The compiled binary embeds it, and SQLite can only load a real
 * file, so it is written once into the data directory.
 */
const resolveVecPath = Effect.fnUntraced(function*(dataDir: string) {
  if (embedded.vecLibrary !== undefined) {
    // SQLite derives the init symbol from the file name, so it must stay `vec0`.
    const target = NodePath.join(dataDir, "lib", `vec0${NodePath.extname(embedded.vecLibrary)}`)
    const bytes = Buffer.from(yield* Effect.promise(() => Bun.file(embedded.vecLibrary!).arrayBuffer()))
    const current = NodeFs.existsSync(target) ? NodeFs.readFileSync(target) : undefined
    if (current === undefined || !bytes.equals(current)) {
      NodeFs.mkdirSync(NodePath.dirname(target), { recursive: true })
      NodeFs.writeFileSync(target, bytes)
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
  prepareSqlite()
  if (config.databasePath !== ":memory:") {
    NodeFs.mkdirSync(NodePath.dirname(config.databasePath), { recursive: true })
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

/** Generates a sortable unique id. */
export const newId = () => Bun.randomUUIDv7()
