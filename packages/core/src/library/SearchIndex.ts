import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/** Rewrites the keyword index rows of these items from their current data. */
export const reindexItems = Effect.fnUntraced(function*(ids: ReadonlyArray<string>) {
  if (ids.length === 0) return
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql<{
    seq: number
    title: string
    summary: string | null
    note: string
    content: string | null
    tags: string | null
    url: string | null
  }>`
    SELECT i.seq, i.title, i.summary, i.note, c.markdown AS content, i.url,
      (SELECT group_concat(t.name, ' ') FROM item_tags it JOIN tags t ON t.id = it.tag_id WHERE it.item_id = i.id) AS tags
    FROM items i LEFT JOIN item_content c ON c.item_id = i.id
    WHERE ${sql.in("i.id", ids)}
  `
  for (const row of rows) {
    yield* sql`DELETE FROM items_fts WHERE rowid = ${row.seq}`
    yield* sql`
      INSERT INTO items_fts (rowid, title, summary, note, content, tags)
      VALUES (${row.seq}, ${row.title}, ${row.summary ?? ""}, ${row.note}, ${[row.url ?? "", row.content ?? ""].join("\n")}, ${row.tags ?? ""})
    `
  }
})

/** Removes index rows for items that are about to be deleted. */
export const unindexItems = Effect.fnUntraced(function*(ids: ReadonlyArray<string>) {
  if (ids.length === 0) return
  const sql = yield* SqlClient.SqlClient
  yield* sql`DELETE FROM items_fts WHERE rowid IN (SELECT seq FROM items WHERE ${sql.in("id", ids)})`
})
