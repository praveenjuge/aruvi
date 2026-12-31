import { expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { Migrator, SqlClient } from "effect/sql"
import { fillSearchIndex, unfilledBelow } from "../src/library/SearchIndex.ts"
import { Library } from "../src/library/Library.ts"
import { libraryMigrations } from "../src/migrations/library.ts"
import { SqliteLive } from "../src/Platform.ts"
import { CloudflareLive, person, TestLibrary } from "./layers.ts"

const ITEMS = 1200

const released = Object.fromEntries(Object.entries(libraryMigrations).filter(([name]) => name === "0001_library"))

/** A library as 0.4.3 left it. */
const oldLibrary = Effect.gen(function*() {
  yield* Migrator.make({})({ loader: Migrator.fromRecord(released) })
  const sql = yield* SqlClient.SqlClient
  const numbers = sql.literal(`WITH RECURSIVE n(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM n WHERE n < ${ITEMS})`)
  yield* sql`
    INSERT INTO items (seq, id, type, title, source, state, created_at, updated_at, saved_at)
    ${numbers} SELECT n, 'item' || n, 'note', 'Boat ' || n, 'web', CASE WHEN n <= 2 THEN 'trashed' ELSE 'active' END, n, n, n FROM n
  `
  yield* sql`INSERT INTO items_fts (rowid, title) SELECT seq, title FROM items`
  yield* sql`INSERT INTO tags (id, name, created_at) VALUES ('t', 'river', 0)`
  yield* sql`INSERT INTO item_tags (item_id, tag_id, added_by, created_at) SELECT id, 't', CASE WHEN seq > 1190 THEN 'ai' ELSE 'person' END, 0 FROM items`
  const passage = (...numbers: ReadonlyArray<number>) => new Uint8Array(Float32Array.from(numbers).buffer)
  for (const [id, vector] of [["item5", passage(1, 0, 0)], ["item5", passage(0, 1, 0)], ["item6", passage(0.6, 0.8, 0)], ["item7", passage(0, 0, 1)]] as const) {
    yield* sql`INSERT INTO chunks (item_id, model, embedding) VALUES (${id}, 'm', ${vector})`
  }
}).pipe(Effect.provide(SqliteLive.pipe(Layer.provide(CloudflareLive))))

it.effect("a library from before keeps its words, tags and meanings, and the oldest items join the search a little later", () =>
  Effect.gen(function*() {
    yield* oldLibrary
    yield* Effect.gen(function*() {
      const library = yield* Library
      const total = Effect.map(library.search({ query: "boat" }), (page) => page.total)
      expect(yield* library.listTags).toEqual([{ name: "river", personCount: ITEMS - 12, aiCount: 10 }])
      expect((yield* library.related("item5")).map(({ id }) => id)).toEqual(["item6"])
      expect(yield* total).toBe(500)
      yield* library.updateItem(person, "item3", { title: "An old boat" })
      yield* library.trashItems(person, ["item4"])
      while ((yield* unfilledBelow) !== null) yield* fillSearchIndex
      expect(yield* total).toBe(ITEMS - 3)
      expect((yield* library.search({ query: "old boat" })).items.map(({ id }) => id)).toEqual(["item3"])
    }).pipe(Effect.provide(TestLibrary))
  }))
