import { defaultAiJobs } from "@aruvi/api/domain/AiSettings"
import { expect, layer } from "@effect/vitest"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"
import { ApiTokens } from "../src/account/ApiTokens.ts"
import { InstanceSettings } from "../src/account/InstanceSettings.ts"
import { Usage } from "../src/account/Usage.ts"
import { BACKGROUND_ROWS, LIBRARY_ROWS, type Report } from "../src/Terms.ts"
import { TestAccounts } from "./layers.ts"

const join = Effect.fnUntraced(function*(...ids: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient
  for (const id of ids) yield* sql`INSERT INTO user ${sql.insert({ id, name: id, email: `${id}@example.com`, emailVerified: 0, createdAt: "2026-01-01", updatedAt: "2026-01-01" })}`
})

layer(TestAccounts, { buildPerTest: true })("accounts", (it) => {
  it.effect("a token works until it's deleted, only for its owner, and shows once", () =>
    Effect.gen(function*() {
      yield* join("alice", "bob")
      const tokens = yield* ApiTokens
      const { token, secret } = yield* tokens.create("alice", "  iPhone Shortcut ", "read")
      expect(secret).toMatch(/^aruvi_[A-Za-z0-9_-]{40,}$/)
      expect(token).toMatchObject({ name: "iPhone Shortcut", access: "read", lastUsedAt: null })
      const owner = yield* tokens.verify(secret)
      expect(owner).toMatchObject({ userId: "alice", token: { id: token.id, access: "read" } })
      expect((yield* tokens.list("alice"))[0]?.lastUsedAt).not.toBeNull()
      expect(yield* tokens.list("bob")).toEqual([])
      expect(yield* tokens.verify(`${secret}x`)).toBeUndefined()
      expect(yield* tokens.verify("not-a-token")).toBeUndefined()
      expect((yield* Effect.flip(tokens.remove("bob", token.id)))._tag).toBe("NotFound")
      yield* tokens.remove("alice", token.id)
      expect(yield* tokens.verify(secret)).toBeUndefined()
      expect((yield* Effect.flip(tokens.create("alice", " ", "write"))).message).toContain("name")
    }))

  it.effect("shares one day's writing between libraries, and none of them can take it all", () =>
    Effect.gen(function*() {
      const usage = yield* Usage
      const wrote = (rows: number, day = 0, aiPausedUntil: number | null = null): Report =>
        ({ day, rows, databaseBytes: 10, filesBytes: 5, ai: [{ kind: "summary", requests: 1, tokens: 7 }], aiUnits: 2, aiPending: 1, aiPausedUntil })
      yield* join("alice")
      expect(yield* usage.terms("alice")).toEqual({ paid: false, ai: defaultAiJobs, aiPausedUntil: null, aiLimit: null, filesLimit: null, day: 0, rowsUpTo: BACKGROUND_ROWS })
      yield* join("bob", "carol")
      expect((yield* usage.terms("alice")).rowsUpTo).toBe(LIBRARY_ROWS)
      yield* usage.report("alice", wrote(LIBRARY_ROWS))
      yield* usage.report("bob", wrote(LIBRARY_ROWS - 1000, 0, 5000))
      const carols = yield* usage.terms("carol")
      expect(carols).toMatchObject({ rowsUpTo: 1000, aiPausedUntil: 5000 })
      // What someone wrote yesterday, or a deleted account says, doesn't count.
      yield* usage.report("nobody", wrote(9))
      expect(yield* usage.total).toMatchObject({ rows: BACKGROUND_ROWS - 1000, databaseBytes: 20, ai: [{ kind: "summary", requests: 2, tokens: 14 }], aiUnits: 4 })
      // Leaving gives none of the day back, or someone could join again and again and use it all up.
      const sql = yield* SqlClient.SqlClient
      yield* sql`DELETE FROM user WHERE id = 'alice'`
      yield* sql`DELETE FROM user WHERE id = 'bob'`
      yield* join("dave")
      expect(yield* usage.terms("carol")).toMatchObject({ rowsUpTo: 1000, aiPausedUntil: 5000 })
      expect(yield* usage.total).toMatchObject({ rows: BACKGROUND_ROWS - 1000, databaseBytes: 0, filesBytes: 0, aiPending: 0, ai: [], aiUnits: 4 })
      yield* TestClock.adjust("1 day")
      yield* usage.report("dave", wrote(0, 1))
      expect(yield* sql`SELECT user_id FROM library_usage`).toEqual([{ user_id: "dave" }])
      expect(yield* usage.terms("carol")).toMatchObject({ day: 1, rowsUpTo: LIBRARY_ROWS, aiPausedUntil: null })
      yield* TestClock.adjust("1 day")
      expect(yield* usage.total).toMatchObject({ rows: 0, databaseBytes: 10, aiUnits: 0 })
      yield* (yield* InstanceSettings).update({ paid: true, ai: false })
      expect(yield* usage.terms("carol")).toMatchObject({ paid: true, ai: null })
    }))
})
