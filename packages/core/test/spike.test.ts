import { SqliteClient } from "@effect/sql-sqlite-bun"
import { it, expect } from "@effect/vitest"
import { Effect } from "effect"

it.effect("bun sqlite works in vitest", () =>
  Effect.gen(function*() {
    const sql = yield* SqliteClient.SqliteClient
    const rows = yield* sql<{ n: number }>`select 1 + 1 as n`
    expect(rows[0]?.n).toBe(2)
  }).pipe(Effect.provide(SqliteClient.layer({ filename: ":memory:" }))))
