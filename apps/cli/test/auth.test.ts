import { AppConfig } from "@aruvi/core/AppConfig"
import { HttpServicesLive, PlatformLive, SqliteLive } from "@aruvi/core/Platform"
import { expect, layer } from "@effect/vitest"
import { getMigrations } from "better-auth/db/migration"
import { Effect, FileSystem, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { Kysely } from "kysely"
import { Services } from "../src/server/BunApp.ts"
import { Auth } from "../src/server/Auth.ts"
import { effectSqliteDialect } from "../src/server/AuthDatabase.ts"

const App = Layer.unwrap(Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const dataDir = yield* fs.makeTempDirectoryScoped({ prefix: "aruvi-test-" })
  return Services.pipe(
    Layer.provide(AppConfig.layerTest(dataDir, { databasePath: `${dataDir}/aruvi.db`, publicUrl: "http://localhost:4100" })),
    Layer.provide(HttpServicesLive)
  )
})).pipe(Layer.provide(PlatformLive))

layer(App)("sign-in tables", (it) => {
  // Better Auth's tables are written out in `migrations/auth.ts`. This fails when
  // an upgrade, or a new plugin, wants a table or column they don't have.
  it.effect("are all in Aruvi's own migrations", () =>
    Effect.gen(function*() {
      const { auth } = yield* Auth
      const { toBeAdded, toBeCreated } = yield* Effect.promise(() => getMigrations(auth.options))
      expect(toBeCreated).toEqual([])
      expect(toBeAdded).toEqual([])
    }))
})

interface Notes {
  readonly note: { readonly id: number; readonly text: string }
}

const Notes = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`CREATE TABLE note (id INTEGER PRIMARY KEY, text TEXT NOT NULL UNIQUE)`
  return { sql, db: new Kysely<Notes>({ dialect: effectSqliteDialect(sql) }) }
})

layer(SqliteLive(":memory:"), { buildPerTest: true })("Better Auth's database", (it) => {
  it.effect("keeps a transaction that commits and drops one that fails", () =>
    Effect.gen(function*() {
      const { sql, db } = yield* Notes
      yield* Effect.promise(() => db.transaction().execute(async (tx) => {
        await tx.insertInto("note").values({ id: 1, text: "kept" }).execute()
        expect(await tx.selectFrom("note").selectAll().execute()).toHaveLength(1)
      }))
      const failed = yield* Effect.promise(() =>
        db.transaction().execute(async (tx) => {
          await tx.insertInto("note").values({ id: 2, text: "dropped" }).execute()
          throw new Error("changed my mind")
        }).catch((error: Error) => error.message)
      )
      expect(failed).toBe("changed my mind")
      expect(yield* sql`SELECT text FROM note`).toEqual([{ text: "kept" }])
    }))

  it.effect("makes other work wait its turn until a transaction ends", () =>
    Effect.gen(function*() {
      const { sql, db } = yield* Notes
      const run = Effect.runPromiseWith(yield* Effect.context())
      const seen = yield* Effect.promise(async () => {
        let other: Promise<ReadonlyArray<unknown>> | undefined
        await db.transaction().execute(async (tx) => {
          await tx.insertInto("note").values({ id: 1, text: "first" }).execute()
          other = run(sql`SELECT text FROM note`)
          await tx.insertInto("note").values({ id: 2, text: "second" }).execute()
        })
        return await other
      })
      expect(seen).toHaveLength(2)
    }))

  it.effect("reports how many rows changed, and SQLite's own error for a duplicate", () =>
    Effect.gen(function*() {
      const { db } = yield* Notes
      yield* Effect.promise(() => db.insertInto("note").values([{ id: 1, text: "a" }, { id: 2, text: "b" }]).execute())
      const deleted = yield* Effect.promise(() => db.deleteFrom("note").where("id", ">", 0).executeTakeFirst())
      expect(deleted.numDeletedRows).toBe(2n)
      yield* Effect.promise(() => db.insertInto("note").values({ id: 1, text: "a" }).execute())
      const error = yield* Effect.promise(() => db.insertInto("note").values({ id: 2, text: "a" }).execute().then(() => "", (error: Error) => error.message))
      expect(error).toContain("UNIQUE constraint")
    }))
})
