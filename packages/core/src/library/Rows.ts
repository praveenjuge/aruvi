import { Effect, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { decodeRows, inList } from "../Database.ts"
import { FetchStatus, type Item, ItemSource, ItemState, type ItemTag, ItemType, TagOrigin } from "@aruvi/api/domain/Item"

const NullableString = Schema.NullOr(Schema.String)
const NullableNumber = Schema.NullOr(Schema.Finite)

/** An item as `itemColumnsSql` selects it. */
export const ItemRow = Schema.Struct({
  id: Schema.String,
  type: ItemType,
  url: NullableString,
  title: Schema.String,
  summary: NullableString,
  note: Schema.String,
  preview_image_url: NullableString,
  cover_url: NullableString,
  favicon_url: NullableString,
  site_name: NullableString,
  state: ItemState,
  trashed_at: NullableNumber,
  read_later_at: NullableNumber,
  pinned_at: NullableNumber,
  remind_at: NullableNumber,
  folder_id: NullableString,
  source: ItemSource,
  created_at: Schema.Finite,
  updated_at: Schema.Finite,
  saved_at: Schema.Finite,
  fetch_status: Schema.NullOr(FetchStatus),
  fetch_error: NullableString,
  word_count: NullableNumber,
  broken_at: NullableNumber,
  file_id: NullableString,
  file_mime: NullableString,
  file_size: NullableNumber,
  file_name: NullableString
})
export type ItemRow = typeof ItemRow.Type

export const decodeItemRows = decodeRows(ItemRow)

const decodeTagRows = decodeRows(Schema.Struct({ item_id: Schema.String, name: Schema.String, added_by: TagOrigin }))

/** The columns `toItem` reads. Use as `SELECT ${itemColumns} FROM items i ...`. */
export const itemColumnsSql = `
  i.id, i.type, i.url, i.title, i.summary, i.note, i.preview_image_url, i.cover_url, i.favicon_url, i.site_name,
  i.state, i.trashed_at, i.read_later_at, i.pinned_at, i.remind_at, i.folder_id, i.source, i.created_at, i.updated_at, i.saved_at,
  c.fetch_status, c.fetch_error, c.word_count, c.broken_at,
  f.id AS file_id, f.mime_type AS file_mime, f.size AS file_size, f.name AS file_name
`

export const itemJoinsSql = `
  LEFT JOIN item_content c ON c.item_id = i.id
  LEFT JOIN files f ON f.item_id = i.id AND f.kind = 'original'
`

const toItem = (row: ItemRow, tags: ReadonlyArray<ItemTag>): Item => ({
  id: row.id,
  type: row.type,
  url: row.url,
  title: row.title,
  summary: row.summary,
  note: row.note,
  previewImageUrl: row.preview_image_url,
  coverUrl: row.cover_url,
  faviconUrl: row.favicon_url,
  siteName: row.site_name,
  state: row.state,
  trashedAt: row.trashed_at,
  readLaterAt: row.read_later_at,
  pinnedAt: row.pinned_at,
  remindAt: row.remind_at,
  folderId: row.folder_id,
  source: row.source,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  savedAt: row.saved_at,
  tags,
  fetchStatus: row.fetch_status ?? "skipped",
  fetchError: row.fetch_error,
  wordCount: row.word_count,
  brokenAt: row.broken_at,
  file: row.file_id === null
    ? null
    : { id: row.file_id, mimeType: row.file_mime!, size: row.file_size!, name: row.file_name }
})

/** Loads tags for a set of item rows and builds `Item`s in the same order. */
export const hydrateItems = Effect.fnUntraced(function*(rows: ReadonlyArray<ItemRow>) {
  if (rows.length === 0) return []
  const sql = yield* SqlClient.SqlClient
  const ids = rows.map((row) => row.id)
  const tagRows = yield* sql`
    SELECT it.item_id, t.name, it.added_by FROM item_tags it JOIN tags t ON t.id = it.tag_id
    WHERE ${inList(sql, "it.item_id", ids)} ORDER BY t.name
  `.pipe(Effect.flatMap(decodeTagRows))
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
  const rows = yield* sql`
    SELECT ${sql.literal(itemColumnsSql)} FROM items i ${sql.literal(itemJoinsSql)}
    WHERE i.user_id = ${userId} AND ${inList(sql, "i.id", ids)}
  `.pipe(Effect.flatMap(decodeItemRows))
  const items = yield* hydrateItems(rows)
  const order = new Map(ids.map((id, i) => [id, i]))
  return items.sort((a, b) => order.get(a.id)! - order.get(b.id)!)
})

