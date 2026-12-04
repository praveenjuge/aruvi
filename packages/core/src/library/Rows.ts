import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import type { Item, ItemTag } from "../domain/Item.ts"

interface ItemRow {
  readonly id: string
  readonly type: Item["type"]
  readonly url: string | null
  readonly title: string
  readonly summary: string | null
  readonly note: string
  readonly preview_image_url: string | null
  readonly favicon_url: string | null
  readonly site_name: string | null
  readonly state: Item["state"]
  readonly trashed_at: number | null
  readonly folder_id: string | null
  readonly source: Item["source"]
  readonly created_at: number
  readonly updated_at: number
  readonly saved_at: number
  readonly fetch_status: Item["fetchStatus"] | null
  readonly fetch_error: string | null
  readonly word_count: number | null
  readonly file_id: string | null
  readonly file_mime: string | null
  readonly file_size: number | null
  readonly file_name: string | null
}

/** The columns `toItem` reads. Use as `SELECT ${itemColumns} FROM items i ...`. */
export const itemColumnsSql = `
  i.id, i.type, i.url, i.title, i.summary, i.note, i.preview_image_url, i.favicon_url, i.site_name,
  i.state, i.trashed_at, i.folder_id, i.source, i.created_at, i.updated_at, i.saved_at,
  c.fetch_status, c.fetch_error, c.word_count,
  f.id AS file_id, f.mime_type AS file_mime, f.size AS file_size, f.name AS file_name
`

export const itemJoinsSql = `
  LEFT JOIN item_content c ON c.item_id = i.id
  LEFT JOIN files f ON f.item_id = i.id
`

const toItem = (row: ItemRow, tags: ReadonlyArray<ItemTag>): Item => ({
  id: row.id,
  type: row.type,
  url: row.url,
  title: row.title,
  summary: row.summary,
  note: row.note,
  previewImageUrl: row.preview_image_url,
  faviconUrl: row.favicon_url,
  siteName: row.site_name,
  state: row.state,
  trashedAt: row.trashed_at,
  folderId: row.folder_id,
  source: row.source,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  savedAt: row.saved_at,
  tags,
  fetchStatus: row.fetch_status ?? "skipped",
  fetchError: row.fetch_error,
  wordCount: row.word_count,
  file: row.file_id === null
    ? null
    : { id: row.file_id, mimeType: row.file_mime!, size: row.file_size!, name: row.file_name }
})

/** Loads tags for a set of item rows and builds `Item`s in the same order. */
export const hydrateItems = Effect.fnUntraced(function*(rows: ReadonlyArray<ItemRow>) {
  if (rows.length === 0) return []
  const sql = yield* SqlClient.SqlClient
  const ids = rows.map((row) => row.id)
  const tagRows = yield* sql<{ item_id: string; name: string; added_by: ItemTag["addedBy"] }>`
    SELECT it.item_id, t.name, it.added_by FROM item_tags it JOIN tags t ON t.id = it.tag_id
    WHERE ${sql.in("it.item_id", ids)} ORDER BY t.name
  `
  const byItem = new Map<string, Array<ItemTag>>()
  for (const row of tagRows) {
    const list = byItem.get(row.item_id) ?? []
    list.push({ name: row.name, addedBy: row.added_by })
    byItem.set(row.item_id, list)
  }
  return rows.map((row) => toItem(row, byItem.get(row.id) ?? []))
})

export const selectItems = Effect.fnUntraced(function*(userId: string, ids: ReadonlyArray<string>) {
  if (ids.length === 0) return []
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql<ItemRow>`
    SELECT ${sql.literal(itemColumnsSql)} FROM items i ${sql.literal(itemJoinsSql)}
    WHERE i.user_id = ${userId} AND ${sql.in("i.id", ids)}
  `
  const items = yield* hydrateItems(rows)
  const order = new Map(ids.map((id, i) => [id, i]))
  return items.sort((a, b) => order.get(a.id)! - order.get(b.id)!)
})

export type { ItemRow }
