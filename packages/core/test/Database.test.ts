import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { AppConfig } from "../src/AppConfig.ts"
import { DatabaseLive } from "../src/Database.ts"
import { PlatformLive } from "../src/Platform.ts"

const TestDatabase = DatabaseLive.pipe(Layer.provideMerge(Layer.merge(AppConfig.layerTest("/tmp/aruvi-test"), PlatformLive)))

describe("Database", () => {
  it.effect("migrates and turns on foreign keys", () =>
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`
      expect(tables.map((t) => t.name)).toEqual(expect.arrayContaining(["items", "folders", "activity", "items_fts"]))
      const [fk] = yield* sql<{ foreign_keys: number }>`PRAGMA foreign_keys`
      expect(fk?.foreign_keys).toBe(1)
    }).pipe(Effect.provide(TestDatabase)))
})
