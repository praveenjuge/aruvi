import { AppConfig } from "@aruvi/core/AppConfig"
import { Address } from "@aruvi/core/Address"
import { EmailSetup } from "@aruvi/core/account/Email"
import { Libraries } from "@aruvi/core/account/Libraries"
import { Hosting } from "@aruvi/core/ops/Hosting"
import { DurableStorage, FilesBucket, HttpServicesLive, SqliteLive } from "@aruvi/core/Platform"
import { runInDurableObject } from "cloudflare:test"
import { env } from "cloudflare:workers"
import { getAuthTables } from "better-auth/db"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { Kysely } from "kysely"
import { describe, expect, it } from "vitest"
import { AccountsServices, AddressServices } from "../src/server/AccountsApp.ts"
import { Auth } from "../src/server/Auth.ts"
import { effectSqliteDialect } from "../src/server/AuthDatabase.ts"

/** Runs a test with a new Durable Object's own storage. Nothing asks the object for a page, so it stays empty. */
const inNewObject = (test: (cloudflare: Layer.Layer<DurableStorage | FilesBucket | EmailSetup | Libraries | Hosting>) => Promise<void>) => () =>
  runInDurableObject(env.ACCOUNTS.get(env.ACCOUNTS.newUniqueId()), (_, state) =>
    test(Layer.mergeAll(
      Layer.succeed(DurableStorage, state.storage),
      Layer.succeed(FilesBucket, env.FILES),
      Layer.succeed(EmailSetup, { adminEmail: "", from: "", send: async () => {} }),
      Layer.succeed(Libraries, { note: () => Effect.void, catchUp: () => Effect.void, hangUp: () => Effect.void, erase: () => Effect.void }),
      Layer.succeed(Hosting, { databaseBytes: () => 0, rowsWritten: () => 0, source: null, backedUpAt: async () => null })
    )))

describe("sign-in tables", () => {
  // Better Auth's tables are written out in `migrations/auth.ts`. This fails when
  // an upgrade, or a new plugin, wants a table or column they don't have.
  it("are all in Aruvi's own migrations", inNewObject((cloudflare) =>
    Effect.gen(function*() {
      const { auth } = yield* Auth
      const sql = yield* SqlClient.SqlClient
      const missing: Array<string> = []
      const wanted = Object.values(getAuthTables(auth.options))
      for (const { modelName, fields } of wanted) {
        const columns = new Set((yield* sql<{ name: string }>`SELECT name FROM pragma_table_info(${modelName})`).map(({ name }) => name))
        const names = ["id", ...Object.entries(fields).map(([key, { fieldName }]) => fieldName ?? key)]
        missing.push(...names.filter((name) => !columns.has(name)).map((name) => `${modelName}.${name}`))
      }
      expect(wanted.length).toBeGreaterThan(5)
      expect(missing).toEqual([])
    }).pipe(
      Effect.provide(AddressServices.pipe(
        Layer.provideMerge(AccountsServices),
        Layer.provide(Layer.mergeAll(AppConfig.layerTest(), HttpServicesLive, Address.layerOf("https://aruvi.example.com"))),
        Layer.provide(cloudflare)
      )),
      Effect.runPromise
    )))
})

interface Notes {
  readonly note: { readonly id: number; readonly text: string }
}

const withNotes = (test: (notes: { readonly sql: SqlClient.SqlClient; readonly db: Kysely<Notes> }) => Promise<void>) =>
  inNewObject((cloudflare) =>
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      yield* sql`CREATE TABLE note (id INTEGER PRIMARY KEY, text TEXT NOT NULL UNIQUE)`
      yield* Effect.promise(() => test({ sql, db: new Kysely<Notes>({ dialect: effectSqliteDialect(sql) }) }))
    }).pipe(Effect.provide(SqliteLive.pipe(Layer.provide(cloudflare))), Effect.runPromise))

describe("Better Auth's database", () => {
  it("keeps a transaction that commits and drops one that fails", withNotes(async ({ sql, db }) => {
    await db.transaction().execute(async (tx) => {
      await tx.insertInto("note").values({ id: 1, text: "kept" }).execute()
      expect(await tx.selectFrom("note").selectAll().execute()).toHaveLength(1)
    })
    const failed = db.transaction().execute(async (tx) => {
      await tx.insertInto("note").values({ id: 2, text: "dropped" }).execute()
      throw new Error("changed my mind")
    })
    await expect(failed).rejects.toThrow("changed my mind")
    expect(await Effect.runPromise(sql`SELECT text FROM note`)).toEqual([{ text: "kept" }])
  }))

  it("makes other work wait its turn until a transaction ends", withNotes(async ({ sql, db }) => {
    let other: Promise<ReadonlyArray<unknown>> | undefined
    await db.transaction().execute(async (tx) => {
      await tx.insertInto("note").values({ id: 1, text: "first" }).execute()
      other = Effect.runPromise(sql`SELECT text FROM note`)
      await tx.insertInto("note").values({ id: 2, text: "second" }).execute()
    })
    expect(await other).toHaveLength(2)
  }))

  it("reports how many rows changed, and SQLite's own error for a duplicate", withNotes(async ({ db }) => {
    await db.insertInto("note").values([{ id: 1, text: "a" }, { id: 2, text: "b" }]).execute()
    expect((await db.deleteFrom("note").where("id", ">", 0).executeTakeFirst()).numDeletedRows).toBe(2n)
    await db.insertInto("note").values({ id: 1, text: "a" }).execute()
    await expect(db.insertInto("note").values({ id: 2, text: "a" }).execute()).rejects.toThrow("UNIQUE constraint")
  }))
})
