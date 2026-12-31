import { Effect } from "effect"
import { SqlClient, type Statement } from "effect/sql"
import { inList } from "../Database.ts"

/** Straight from the items to the index, so no text passes through memory here. */
const index = (sql: SqlClient.SqlClient, which: Statement.Fragment) =>
  sql`
    INSERT OR REPLACE INTO items_fts (rowid, title, summary, note, content, tags)
    SELECT i.seq, i.title, COALESCE(i.summary, ''),
      i.note || COALESCE(char(10) || (SELECT group_concat(h.quote || ' ' || h.note, char(10)) FROM highlights h WHERE h.item_id = i.id), ''),
      COALESCE(i.url, '') || char(10) || COALESCE(c.markdown, ''),
      COALESCE((SELECT group_concat(t.name, ' ') FROM item_tags it JOIN tags t ON t.id = it.tag_id WHERE it.item_id = i.id), '')
    FROM items i LEFT JOIN item_content c ON c.item_id = i.id
    WHERE ${which}
  `

export const reindexItems = Effect.fnUntraced(function*(ids: ReadonlyArray<string>) {
  if (ids.length === 0) return
  const sql = yield* SqlClient.SqlClient
  yield* index(sql, inList(sql, "i.id", ids))
})

export const unindexItems = Effect.fnUntraced(function*(ids: ReadonlyArray<string>) {
  if (ids.length === 0) return
  const sql = yield* SqlClient.SqlClient
  yield* sql`DELETE FROM items_fts WHERE rowid IN (SELECT seq FROM items WHERE ${inList(sql, "id", ids)})`
})

const FILL = 500

export const unfilledBelow = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const [row] = yield* sql<{ below: number }>`SELECT below FROM search_unfilled`
  return row?.below ?? null
})

/** Puts the next items in the index, newest first. */
export const fillSearchIndex = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const below = yield* unfilledBelow
  if (below === null) return
  const next = yield* sql<{ seq: number }>`SELECT seq FROM items WHERE seq < ${below} ORDER BY seq DESC LIMIT ${FILL}`
  const from = next.at(-1)?.seq
  if (from !== undefined) yield* index(sql, sql`i.seq >= ${from} AND i.seq < ${below}`)
  yield* next.length < FILL ? sql`DELETE FROM search_unfilled` : sql`UPDATE search_unfilled SET below = ${from!}`
}).pipe((fill) => Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(fill)))

/**
 * Notices that the index is empty though the library isn't: after the update
 * that made it anew, or after starting from a backup, which leaves it out. The
 * newest items go in at once and a chore does the rest, because a large
 * library's would keep it from starting. The tags are counted again too, as
 * a backup can be made while they change.
 */
export const startSearchIndex = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const [state] = yield* sql<{ empty: number; last: number | null }>`
    SELECT NOT EXISTS (SELECT 1 FROM items_fts) AS empty, (SELECT MAX(seq) FROM items) AS last
  `
  if (state!.empty === 0 || state!.last === null) return
  yield* sql`
    UPDATE tags SET person_count = COALESCE(n.person, 0), ai_count = COALESCE(n.ai, 0) FROM (
      SELECT t.id, SUM(it.added_by = 'person') AS person, SUM(it.added_by = 'ai') AS ai
      FROM tags t LEFT JOIN item_tags it ON it.tag_id = t.id AND (SELECT state FROM items WHERE id = it.item_id) != 'trashed'
      GROUP BY t.id
    ) n WHERE n.id = tags.id
  `
  yield* sql`INSERT OR REPLACE INTO search_unfilled (id, below) VALUES (1, ${state!.last + 1})`
  yield* fillSearchIndex
}).pipe((start) => Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(start)))
