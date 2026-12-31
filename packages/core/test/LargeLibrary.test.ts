import { describe, expect, layer } from "@effect/vitest"
import { DurableStorage } from "../src/Platform.ts"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { Library } from "../src/library/Library.ts"
import { reindexItems } from "../src/library/SearchIndex.ts"
import { person, TestLibrary } from "./layers.ts"

const ITEMS = 5000
const TAGS = 50
const RARE = 5
const PAGE = 60

let count = { rowsRead: () => 0, forget: () => {} }

const CountingStorage = (Layer.effect(DurableStorage, Effect.map(DurableStorage, (storage) => {
  const cursors: Array<{ readonly rowsRead: number }> = []
  count = {
    rowsRead: () => cursors.reduce((sum, { rowsRead }) => sum + rowsRead, 0),
    forget: () => void cursors.splice(0)
  }
  const sql = new Proxy(storage.sql, {
    get: (target, name) => {
      if (name === "exec") {
        return (query: string, ...values: Array<unknown>) => {
          const cursor = target.exec(query, ...values)
          cursors.push(cursor)
          return cursor
        }
      }
      const value = Reflect.get(target, name, target)
      return typeof value === "function" ? value.bind(target) : value
    }
  })
  return new Proxy(storage, {
    get: (target, name) => {
      if (name === "sql") return sql
      const value = Reflect.get(target, name, target)
      return typeof value === "function" ? value.bind(target) : value
    }
  })
})) as unknown) as Layer.Layer<DurableStorage>

/** Every item has three tags, one item in ten says "boat", and each word starts with one of 20 letters. */
const fill = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const numbers = sql.literal(`WITH RECURSIVE n(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM n WHERE n < ${ITEMS})`)
  yield* sql`INSERT INTO tags (id, name, created_at) ${numbers} SELECT 'tag' || n, 'topic' || n, 0 FROM n WHERE n <= ${TAGS}`
  yield* sql`
    INSERT INTO items (seq, id, type, title, note, source, created_at, updated_at, saved_at)
    ${numbers} SELECT n, 'item' || n, 'note', 'Note ' || n, CASE WHEN n % 10 = 0 THEN 'boat' ELSE 'car' END, 'web', n, n, n FROM n
  `
  yield* sql`INSERT INTO item_content (item_id, fetch_status) ${numbers} SELECT 'item' || n, 'skipped' FROM n`
  for (const step of [0, 1, 2]) {
    yield* sql`
      INSERT INTO item_tags (item_id, tag_id, added_by, created_at)
      ${numbers} SELECT 'item' || n, 'tag' || ${sql.literal(`((n + ${step * 7}) % ${TAGS} + 1)`)}, 'person', 0 FROM n
    `
  }
  yield* sql`INSERT INTO tags (id, name, created_at) VALUES ('rare', 'rare', 0)`
  yield* sql`INSERT INTO item_tags (item_id, tag_id, added_by, created_at) SELECT id, 'rare', 'person', 0 FROM items WHERE seq <= ${RARE}`
  yield* sql`INSERT INTO item_vectors (seq, model, passages, vectors) SELECT seq, 'm', 1, CASE WHEN seq <= ${RARE} THEN x'7F00' ELSE x'007F' END FROM items`
  yield* reindexItems((yield* sql<{ id: string }>`SELECT id FROM items`).map(({ id }) => id))
})

/**
 * Rows read stand in for time: they're the same on every machine, and
 * Cloudflare bills and limits them. A request may read a few rows for each
 * one it shows, and never all of the library.
 */
describe("a large library", () => {
  layer(TestLibrary.pipe(Layer.provideMerge(CountingStorage)))((it) => {
    it.effect("answers everyday requests without reading all of it", () =>
      Effect.gen(function*() {
        yield* fill
        const library = yield* Library
        yield* library.createFolder(person, { name: "Boats", query: "boat" })
        yield* library.createFolder(person, { name: "Topic", query: "tag:topic3" })
        yield* library.listFolders
        yield* library.related("item1")
        const read = <A, E, R>(request: Effect.Effect<A, E, R>) =>
          Effect.gen(function*() {
            count.forget()
            yield* request
            return count.rowsRead()
          })
        const tagged = (ITEMS / TAGS) * 3
        const requests = {
          "the first page": [yield* read(library.search({ query: "", limit: PAGE })), ITEMS + PAGE * 20],
          "tags": [yield* read(library.listTags), TAGS * 3],
          "tag cleanup": [yield* read(library.tagCleanup), TAGS * 3],
          "folders": [yield* read(library.listFolders), 100],
          "a tag": [yield* read(library.search({ query: "tag:topic3", limit: PAGE })), tagged * 10 + PAGE * 20],
          "a rare tag": [yield* read(library.search({ query: "tag:rare", limit: PAGE })), RARE * 30],
          "related items": [yield* read(library.related("item1")), RARE * 30],
          "without a tag": [yield* read(library.search({ query: "-tag:topic3", limit: PAGE })), ITEMS * 3]
        } as const
        const over = Object.entries(requests).filter(([, [rows, most]]) => rows > most).map(([name, [rows, most]]) => `${name}: read ${rows} rows, at most ${most}`)
        expect(over).toEqual([])
      }), 60_000)
  })
})
