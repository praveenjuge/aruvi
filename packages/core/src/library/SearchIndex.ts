import { Effect, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { decodeRows, inList } from "../Database.ts"

const decodeIndexRows = decodeRows(Schema.Struct({
  seq: Schema.Finite,
  title: Schema.String,
  summary: Schema.NullOr(Schema.String),
  note: Schema.String,
  content: Schema.NullOr(Schema.String),
  tags: Schema.NullOr(Schema.String),
  url: Schema.NullOr(Schema.String),
  highlights: Schema.NullOr(Schema.String)
}))

/** Rewrites the keyword index rows of these items from their current data. */
export const reindexItems = Effect.fnUntraced(function*(ids: ReadonlyArray<string>) {
  if (ids.length === 0) return
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql`
    SELECT i.seq, i.title, i.summary, i.note, c.markdown AS content, i.url,
      (SELECT group_concat(t.name, ' ') FROM item_tags it JOIN tags t ON t.id = it.tag_id WHERE it.item_id = i.id) AS tags,
      (SELECT group_concat(h.quote || ' ' || h.note, char(10)) FROM highlights h WHERE h.item_id = i.id) AS highlights
    FROM items i LEFT JOIN item_content c ON c.item_id = i.id
    WHERE ${inList(sql, "i.id", ids)}
  `.pipe(Effect.flatMap(decodeIndexRows))
  for (const row of rows) {
    yield* sql`DELETE FROM items_fts WHERE rowid = ${row.seq}`
    yield* sql`
      INSERT INTO items_fts (rowid, title, summary, note, content, tags)
      VALUES (${row.seq}, ${row.title}, ${row.summary ?? ""}, ${row.highlights === null ? row.note : `${row.note}\n${row.highlights}`}, ${[row.url ?? "", row.content ?? ""].join("\n")}, ${row.tags ?? ""})
    `
  }
})

/** Removes index rows for items that are about to be deleted. */
export const unindexItems = Effect.fnUntraced(function*(ids: ReadonlyArray<string>) {
  if (ids.length === 0) return
  const sql = yield* SqlClient.SqlClient
  yield* sql`DELETE FROM items_fts WHERE rowid IN (SELECT seq FROM items WHERE ${inList(sql, "id", ids)})`
})
