import { Duration, Effect, Exit, Scope } from "effect"
import { type SqlClient, type SqlConnection } from "effect/sql"
import {
  CompiledQuery,
  type DatabaseConnection,
  type Dialect,
  type Driver,
  type QueryResult,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler
} from "kysely"

/**
 * How long Better Auth may wait for the database before giving up. Only a
 * bug, such as a query on the shared connection while it is held, waits
 * this long; normal waits are milliseconds.
 */
const acquireTimeout = Duration.seconds(30)

/**
 * Runs an effect, and on failure throws SQLite's own error, so Better Auth
 * can tell a unique-constraint violation from other failures.
 */
const runSurfacingSqliteErrors = async <A>(effect: Effect.Effect<A, unknown>) => {
  const exit = await Effect.runPromiseExit(effect)
  if (Exit.isSuccess(exit)) return exit.value
  const failure = exit.cause.reasons.find((reason) => reason._tag === "Fail")
  let error: unknown = failure?._tag === "Fail" ? failure.error : exit.cause
  for (let depth = 0; depth < 6 && error !== null && typeof error === "object"; depth++) {
    const code = (error as { code?: unknown }).code
    if (typeof code === "string" && code.startsWith("SQLITE")) break
    const next = (error as { cause?: unknown; reason?: { cause?: unknown } }).reason?.cause ?? (error as { cause?: unknown }).cause
    if (next === undefined) break
    error = next
  }
  throw error
}

const readsRows = (sql: string) => /^\s*(select|with|pragma|explain)\b/i.test(sql) || /\breturning\b/i.test(sql)

class EffectConnection implements DatabaseConnection {
  constructor(
    readonly connection: SqlConnection.Connection,
    readonly scope: Scope.Closeable
  ) {}

  async executeQuery<R>(compiled: CompiledQuery): Promise<QueryResult<R>> {
    const params = compiled.parameters as ReadonlyArray<unknown>
    const connection = this.connection
    return runSurfacingSqliteErrors(Effect.gen(function*() {
      const rows = yield* connection.execute(compiled.sql, params, undefined)
      if (readsRows(compiled.sql)) return { rows: rows as Array<R> } as QueryResult<R>
      const [info] = yield* connection.execute("SELECT changes() AS changes, last_insert_rowid() AS id", [], undefined)
      const { changes, id } = info as { changes: number; id: number }
      return { rows: [] as Array<R>, numAffectedRows: BigInt(changes), insertId: BigInt(id) } as QueryResult<R>
    }))
  }

  async *streamQuery(): AsyncIterableIterator<QueryResult<never>> {
    throw new Error("Streaming queries aren't supported.")
  }
}

class EffectDriver implements Driver {
  constructor(readonly sql: SqlClient.SqlClient) {}

  async init() {}

  /** Reserves the one SQLite connection until Better Auth releases it. */
  async acquireConnection(): Promise<DatabaseConnection> {
    const sql = this.sql
    return Effect.runPromise(Effect.gen(function*() {
      const scope = yield* Scope.make()
      const connection = yield* sql.reserve.pipe(
        Scope.provide(scope),
        Effect.timeoutOrElse({
          duration: acquireTimeout,
          orElse: () => Effect.die(new Error("Better Auth waited too long for the database connection."))
        })
      )
      return new EffectConnection(connection, scope) as DatabaseConnection
    }))
  }

  async beginTransaction(connection: DatabaseConnection) {
    await connection.executeQuery(CompiledQuery.raw("BEGIN IMMEDIATE"))
  }

  async commitTransaction(connection: DatabaseConnection) {
    await connection.executeQuery(CompiledQuery.raw("COMMIT"))
  }

  async rollbackTransaction(connection: DatabaseConnection) {
    await connection.executeQuery(CompiledQuery.raw("ROLLBACK"))
  }

  async releaseConnection(connection: DatabaseConnection) {
    await Effect.runPromise(Scope.close((connection as EffectConnection).scope, Exit.void))
  }

  async destroy() {}
}

/**
 * A Kysely dialect that runs Better Auth's queries on Aruvi's own SQLite
 * connection. One connection means Better Auth and Aruvi never wait on each
 * other's locks: they take turns through Effect's connection semaphore.
 */
export const effectSqliteDialect = (sql: SqlClient.SqlClient): Dialect => ({
  createAdapter: () => new SqliteAdapter(),
  createDriver: () => new EffectDriver(sql),
  createIntrospector: (db) => new SqliteIntrospector(db),
  createQueryCompiler: () => new SqliteQueryCompiler()
})
