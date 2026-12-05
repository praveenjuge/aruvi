import { Clock, Effect, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { decodeRows, newId } from "../Database.ts"
import { TagOrigin } from "@aruvi/api/domain/Item"

/** Item columns a change may write. */
export const ItemColumns = [
  "type",
  "url",
  "url_key",
  "title",
  "summary",
  "note",
  "preview_image_url",
  "favicon_url",
  "site_name",
  "state",
  "trashed_at",
  "folder_id",
  "saved_at"
] as const
export type ItemColumn = (typeof ItemColumns)[number]
export type ItemFields = { readonly [K in ItemColumn]?: string | number | null }

const FieldValue = Schema.NullOr(Schema.Union([Schema.String, Schema.Finite]))

const FolderRow = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  parent_id: Schema.NullOr(Schema.String),
  created_at: Schema.Finite
})
type FolderRow = typeof FolderRow.Type
const decodeFolderRows = decodeRows(FolderRow)

/**
 * How to put things back the way they were. Each entry holds the value before
 * the change: fields, a tag link's origin (`null` when it didn't exist), a
 * folder row (`null` when the change created it), and items the change
 * created, which undo moves to the trash.
 */
export const UndoPlan = Schema.Struct({
  items: Schema.Array(Schema.Struct({ id: Schema.String, fields: Schema.Record(Schema.String, FieldValue) })),
  tags: Schema.Array(Schema.Struct({ itemId: Schema.String, name: Schema.String, origin: Schema.NullOr(TagOrigin) })),
  folders: Schema.Array(Schema.Struct({ id: Schema.String, row: Schema.NullOr(FolderRow) })),
  created: Schema.Array(Schema.String)
})
export type UndoPlan = typeof UndoPlan.Type

export const isEmptyPlan = (plan: UndoPlan) =>
  plan.items.length === 0 && plan.tags.length === 0 && plan.folders.length === 0 && plan.created.length === 0

export interface NewItem {
  readonly id: string
  readonly type: "link" | "note" | "image" | "pdf"
  readonly url: string | null
  readonly urlKey: string | null
  readonly title: string
  readonly note: string
  readonly folderId: string | null
  readonly source: "web" | "rest" | "mcp"
  /** Its save time, for imports that keep when a link was first saved. Left out, it goes to the top of the library. */
  readonly savedAt?: number | undefined
}

/**
 * Applies changes to one user's library and remembers what each touched
 * looked like before, so the whole set can be undone later.
 */
export const makeRecorder = Effect.fnUntraced(function*(userId: string) {
  const sql = yield* SqlClient.SqlClient
  const now = yield* Clock.currentTimeMillis

  const items = new Map<string, Record<string, string | number | null>>()
  const tags = new Map<string, { itemId: string; name: string; origin: TagOrigin | null }>()
  const folders = new Map<string, FolderRow | null>()
  const created = new Set<string>()
  const changedFolders = new Set<string>()
  let tagsChanged = false

  const updateItem = Effect.fnUntraced(function*(id: string, fields: ItemFields) {
    const columns = Object.keys(fields) as Array<ItemColumn>
    if (columns.length === 0) return
    const [current] = yield* sql<Record<string, string | number | null>>`
      SELECT ${sql.literal(columns.join(", "))} FROM items WHERE id = ${id} AND user_id = ${userId}
    `
    if (current === undefined) return
    const before = items.get(id) ?? {}
    let changed = false
    for (const column of columns) {
      if (current[column] === fields[column]) continue
      changed = true
      if (!(column in before) && !created.has(id)) before[column] = current[column] ?? null
    }
    if (!changed) return
    items.set(id, before)
    yield* sql`UPDATE items SET ${sql.update({ ...fields, updated_at: now })} WHERE id = ${id} AND user_id = ${userId}`
  })

  /** A save time later than any in this library, so the newest save is always first. */
  const nextSavedAt = Effect.fnUntraced(function*() {
    const [row] = yield* sql<{ latest: number | null }>`SELECT MAX(saved_at) AS latest FROM items WHERE user_id = ${userId}`
    return Math.max(now, (row?.latest ?? 0) + 1)
  })

  const insertItem = Effect.fnUntraced(function*(item: NewItem) {
    const savedAt = item.savedAt ?? (yield* nextSavedAt())
    yield* sql`INSERT INTO items ${
      sql.insert({
        id: item.id,
        user_id: userId,
        type: item.type,
        url: item.url,
        url_key: item.urlKey,
        title: item.title,
        note: item.note,
        folder_id: item.folderId,
        source: item.source,
        state: "active",
        created_at: now,
        updated_at: now,
        saved_at: savedAt
      })
    }`
    yield* sql`INSERT INTO item_content ${
      sql.insert({ item_id: item.id, user_id: userId, fetch_status: item.type === "link" ? "pending" : "skipped" })
    }`
    created.add(item.id)
  })

  const tagId = Effect.fnUntraced(function*(name: string) {
    yield* sql`
      INSERT INTO tags (id, user_id, name, created_at) VALUES (${newId()}, ${userId}, ${name}, ${now})
      ON CONFLICT (user_id, name) DO NOTHING
    `
    const [row] = yield* sql<{ id: string }>`SELECT id FROM tags WHERE user_id = ${userId} AND name = ${name}`
    return row!.id
  })

  /** Sets who added a tag to an item, or removes the link with `null`. */
  const setTag = Effect.fnUntraced(function*(itemId: string, name: string, origin: TagOrigin | null) {
    const [current] = yield* sql<{ added_by: TagOrigin }>`
      SELECT it.added_by FROM item_tags it JOIN tags t ON t.id = it.tag_id
      WHERE it.item_id = ${itemId} AND t.user_id = ${userId} AND t.name = ${name}
    `
    const previous = current?.added_by ?? null
    if (previous === origin) return
    const key = `${itemId}\u0000${name}`
    if (!tags.has(key)) tags.set(key, { itemId, name, origin: previous })
    tagsChanged = true
    const id = yield* tagId(name)
    if (origin === null) {
      yield* sql`DELETE FROM item_tags WHERE item_id = ${itemId} AND tag_id = ${id}`
    } else {
      yield* sql`
        INSERT INTO item_tags (item_id, tag_id, user_id, added_by, created_at)
        VALUES (${itemId}, ${id}, ${userId}, ${origin}, ${now})
        ON CONFLICT (item_id, tag_id) DO UPDATE SET added_by = excluded.added_by
      `
    }
    yield* sql`UPDATE items SET updated_at = ${now} WHERE id = ${itemId}`
    if (!items.has(itemId)) items.set(itemId, {})
  })

  const folderRow = (id: string) =>
    sql`SELECT id, name, parent_id, created_at FROM folders WHERE id = ${id} AND user_id = ${userId}`.pipe(
      Effect.flatMap(decodeFolderRows),
      Effect.map((rows) => rows[0] ?? null)
    )

  const rememberFolder = Effect.fnUntraced(function*(id: string) {
    changedFolders.add(id)
    if (folders.has(id)) return
    folders.set(id, yield* folderRow(id))
  })

  const insertFolder = Effect.fnUntraced(function*(folder: { id: string; name: string; parentId: string | null }) {
    yield* rememberFolder(folder.id)
    yield* sql`INSERT INTO folders ${
      sql.insert({
        id: folder.id,
        user_id: userId,
        name: folder.name,
        parent_id: folder.parentId,
        created_at: now,
        updated_at: now
      })
    }`
  })

  const updateFolder = Effect.fnUntraced(function*(id: string, fields: { name?: string; parent_id?: string | null }) {
    yield* rememberFolder(id)
    yield* sql`UPDATE folders SET ${sql.update({ ...fields, updated_at: now })} WHERE id = ${id} AND user_id = ${userId}`
  })

  /** Puts a folder row back as it was, creating it again if it was deleted. */
  const restoreFolder = Effect.fnUntraced(function*(row: FolderRow) {
    yield* rememberFolder(row.id)
    yield* sql`
      INSERT INTO folders (id, user_id, name, parent_id, created_at, updated_at)
      VALUES (${row.id}, ${userId}, ${row.name}, ${row.parent_id}, ${row.created_at}, ${now})
      ON CONFLICT (id) DO UPDATE SET name = excluded.name, parent_id = excluded.parent_id, updated_at = excluded.updated_at
    `
  })

  /** Deletes an empty folder. Callers move its items and subfolders first. */
  const deleteFolder = Effect.fnUntraced(function*(id: string) {
    yield* rememberFolder(id)
    yield* sql`DELETE FROM folders WHERE id = ${id} AND user_id = ${userId}`
  })

  const plan = (): UndoPlan => ({
    items: [...items].filter(([, fields]) => Object.keys(fields).length > 0).map(([id, fields]) => ({ id, fields })),
    tags: [...tags.values()],
    folders: [...folders].map(([id, row]) => ({ id, row })),
    created: [...created]
  })

  return {
    now,
    userId,
    nextSavedAt,
    updateItem,
    insertItem,
    setTag,
    insertFolder,
    updateFolder,
    restoreFolder,
    deleteFolder,
    plan,
    /** Ids of items whose fields or tags changed, for re-indexing and live updates. */
    changedItems: () => [...new Set([...items.keys(), ...created])],
    changedFolders: () => [...changedFolders],
    tagsChanged: () => tagsChanged
  }
})

export type Recorder = Effect.Success<ReturnType<typeof makeRecorder>>

/** Applies an undo plan through a recorder, which then holds the plan to redo it. */
export const applyPlan = Effect.fnUntraced(function*(recorder: Recorder, plan: UndoPlan) {
  const sql = yield* SqlClient.SqlClient
  // Folders first, parents before children, so items can point at them again.
  const restored = plan.folders.filter((f) => f.row !== null).map((f) => f.row!)
  const pending = new Map(restored.map((row) => [row.id, row]))
  while (pending.size > 0) {
    const ready = [...pending.values()].filter((row) => row.parent_id === null || !pending.has(row.parent_id))
    const batch = ready.length > 0 ? ready : [...pending.values()]
    for (const row of batch) {
      yield* recorder.restoreFolder(row)
      pending.delete(row.id)
    }
  }
  for (const { id, fields } of plan.items) {
    yield* recorder.updateItem(id, fields as ItemFields)
  }
  for (const { itemId, name, origin } of plan.tags) {
    yield* recorder.setTag(itemId, name, origin)
  }
  for (const id of plan.created) {
    yield* recorder.updateItem(id, { state: "trashed", trashed_at: recorder.now })
  }
  // Folders the change created go last, once nothing but trashed items points
  // at them. Children were made after their parents, so the newest go first.
  // Trashed items leave the folder through the recorder, so a redo puts them back in it.
  for (const { id, row } of plan.folders.toReversed()) {
    if (row !== null) continue
    const [children] = yield* sql<{ n: number }>`
      SELECT (SELECT COUNT(*) FROM folders WHERE parent_id = ${id})
        + (SELECT COUNT(*) FROM items WHERE folder_id = ${id} AND state != 'trashed') AS n
    `
    if ((children?.n ?? 0) > 0) continue
    const trashed = yield* sql<{ id: string }>`SELECT id FROM items WHERE folder_id = ${id} AND user_id = ${recorder.userId}`
    for (const item of trashed) yield* recorder.updateItem(item.id, { folder_id: null })
    yield* recorder.deleteFolder(id)
  }
})
