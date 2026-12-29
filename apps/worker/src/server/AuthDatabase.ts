import { Deferred, Duration, Effect, Exit, Fiber, Option } from "effect"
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
const runSurfacingSqliteErrors = async <A, E>(effect: Effect.Effect<A, E>) => {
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

const waitForConnection = Effect.timeoutOrElse({
  duration: acquireTimeout,
  orElse: () => Effect.die(new Error("Better Auth waited too long for the database connection."))
})

const reserve = (sql: SqlClient.SqlClient) => waitForConnection(sql.reserve)

/** Ends the transaction's fiber when Better Auth asks for a rollback. */
const rolledBack = { _tag: "RolledBack" } as const

const readsRows = (sql: string) => /^\s*(select|with|pragma|explain)\b/i.test(sql) || /\breturning\b/i.test(sql)

type Run = <A, E>(use: (connection: SqlConnection.Connection) => Effect.Effect<A, E>) => Promise<A>

/** What Better Auth holds while it works. Queries go straight to the database, or to the open transaction. */
class EffectConnection implements DatabaseConnection {
  transaction: { readonly run: Run; readonly end: (outcome: "commit" | "rollback") => Promise<void> } | undefined
  constructor(readonly sql: SqlClient.SqlClient) {}

  /** Holds the one SQLite connection for a single query. */
  readonly runAlone: Run = (use) =>
    runSurfacingSqliteErrors(Effect.scoped(Effect.flatMap(reserve(this.sql), use)))

  async executeQuery<R>(compiled: CompiledQuery): Promise<QueryResult<R>> {
    const params = compiled.parameters as ReadonlyArray<unknown>
    const run = this.transaction?.run ?? this.runAlone
    return run((connection) => Effect.gen(function*() {
      const rows = yield* connection.execute(compiled.sql, params, undefined)
      if (readsRows(compiled.sql)) return { rows: rows as Array<R> } as QueryResult<R>
      const [info] = yield* connection.execute("SELECT changes() AS changes, last_insert_rowid() AS id", [], undefined)
      const { changes, id } = info as { changes: number; id: number }
      return { rows: [] as Array<R>, numAffectedRows: BigInt(changes), insertId: BigInt(id) } as QueryResult<R>
    }))
  }

  /**
   * Opens a transaction the way the runtime wants it: a Durable Object refuses
   * `BEGIN` and only knows a callback. So one fiber sits inside Effect's
   * transaction, lending out its connection until Better Auth commits.
   */
  async begin() {
    const sql = this.sql
    const opened = Deferred.makeUnsafe<SqlConnection.Connection>()
    const ended = Deferred.makeUnsafe<void, typeof rolledBack>()
    const fiber = Effect.runFork(sql.withTransaction(Effect.gen(function*() {
      const [connection] = Option.getOrThrow(yield* Effect.serviceOption(sql.transactionService))
      yield* Deferred.succeed(opened, connection)
      yield* Deferred.await(ended)
    })))
    const connection = await runSurfacingSqliteErrors(
      Effect.raceFirst(Deferred.await(opened), Effect.andThen(Fiber.join(fiber), Effect.never)).pipe(waitForConnection)
    ).catch((error: unknown) => {
      fiber.interruptUnsafe()
      throw error
    })
    this.transaction = {
      run: (use) => runSurfacingSqliteErrors(use(connection)),
      end: (outcome) => {
        this.transaction = undefined
        return runSurfacingSqliteErrors(
          (outcome === "commit" ? Deferred.succeed(ended, undefined) : Deferred.fail(ended, rolledBack)).pipe(
            Effect.andThen(Fiber.join(fiber)),
            Effect.catchIf((error) => error === rolledBack, () => Effect.void)
          )
        )
      }
    }
  }

  streamQuery(): AsyncIterableIterator<QueryResult<never>> {
    throw new Error("Streaming queries aren't supported.")
  }
}

class EffectDriver implements Driver {
  constructor(readonly sql: SqlClient.SqlClient) {}

  async init() {}

  async acquireConnection(): Promise<DatabaseConnection> {
    return new EffectConnection(this.sql)
  }

  async beginTransaction(connection: DatabaseConnection) {
    await (connection as EffectConnection).begin()
  }

  async commitTransaction(connection: DatabaseConnection) {
    await (connection as EffectConnection).transaction?.end("commit")
  }

  async rollbackTransaction(connection: DatabaseConnection) {
    await (connection as EffectConnection).transaction?.end("rollback")
  }

  async releaseConnection() {}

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
