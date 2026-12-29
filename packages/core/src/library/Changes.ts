import { Clock, Effect, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { decodeRows, newId } from "../Database.ts"
import { type ChangeResult, TagOrigin } from "@aruvi/api/domain/Item"
import type { Actor } from "@aruvi/api/domain/User"
import type { LibraryEvents } from "./Events.ts"
import { reindexItems } from "./SearchIndex.ts"

/** Who is changing the library, for whom, and why. */
export interface Caller {
  readonly userId: string
  readonly actor: Actor
  /** The reason an agent gave. Shown in the activity log. */
  readonly reason?: string | undefined
}

/** Quotes a name for a change summary, cut short when it's long. */
export const quote = (text: string) => `“${text.length > 60 ? `${text.slice(0, 57)}…` : text}”`
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
export const itemLabel = (item: { title: string; url: string | null }) => quote(item.title || item.url || "Untitled")

/** A failed query is a bug, not something a caller can handle, so it dies. */
export const orDie = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.catchTag(effect as Effect.Effect<A, E | { readonly _tag: "SqlError" }, R>, "SqlError", (error) => Effect.die(error)) as Effect.Effect<A, Exclude<E, { readonly _tag: "SqlError" }>, R>

/** Item columns a change may write. */
export const ItemColumns = [
  "type",
  "url",
  "url_key",
  "title",
  "summary",
  "note",
  "preview_image_url",
  "cover_url",
  "favicon_url",
  "site_name",
  "state",
  "trashed_at",
  "read_later_at",
  "pinned_at",
  "remind_at",
  "folder_id",
  "saved_at"
] as const
export type ItemColumn = (typeof ItemColumns)[number]
/** The columns the search index holds. Writing any other leaves it alone, since rewriting it means the whole page text. */
const IndexedColumns: ReadonlySet<ItemColumn> = new Set(["title", "summary", "note", "url"])
export type ItemFields = { readonly [K in ItemColumn]?: string | number | null }

const FieldValue = Schema.NullOr(Schema.Union([Schema.String, Schema.Finite]))

const FolderRow = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  parent_id: Schema.NullOr(Schema.String),
  query: Schema.optionalKey(Schema.NullOr(Schema.String)),
  created_at: Schema.Finite
})
type FolderRow = typeof FolderRow.Type
const decodeFolderRows = decodeRows(FolderRow)

const HighlightRow = Schema.Struct({
  id: Schema.String,
  item_id: Schema.String,
  quote: Schema.String,
  prefix: Schema.String,
  note: Schema.String,
  created_at: Schema.Finite
})
export type HighlightRow = typeof HighlightRow.Type
const decodeHighlightRows = decodeRows(HighlightRow)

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
  created: Schema.Array(Schema.String),
  /** Highlights as they were: `null` when the change made it. */
  highlights: Schema.optionalKey(Schema.Array(Schema.Struct({ id: Schema.String, row: Schema.NullOr(HighlightRow) })))
})
export type UndoPlan = typeof UndoPlan.Type

export const isEmptyPlan = (plan: UndoPlan) =>
  plan.items.length === 0 && plan.tags.length === 0 && plan.folders.length === 0 && plan.created.length === 0 &&
  (plan.highlights?.length ?? 0) === 0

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
  const highlights = new Map<string, HighlightRow | null>()
  const highlightItems = new Set<string>()
  /** Items whose words changed. */
  const reworded = new Set<string>()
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
      if (IndexedColumns.has(column)) reworded.add(id)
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
      sql.insert({ item_id: item.id, user_id: userId, fetch_status: item.type === "link" ? "pending" : "skipped", link_checked_at: item.type === "link" ? now : null })
    }`
    created.add(item.id)
    reworded.add(item.id)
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
    // Who added a tag isn't in the index, only which tags there are.
    if (previous === null || origin === null) reworded.add(itemId)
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
    sql`SELECT id, name, parent_id, query, created_at FROM folders WHERE id = ${id} AND user_id = ${userId}`.pipe(
      Effect.flatMap(decodeFolderRows),
      Effect.map((rows) => rows[0] ?? null)
    )

  const rememberFolder = Effect.fnUntraced(function*(id: string) {
    changedFolders.add(id)
    if (folders.has(id)) return
    folders.set(id, yield* folderRow(id))
  })

  const insertFolder = Effect.fnUntraced(function*(folder: { id: string; name: string; parentId: string | null; query?: string | null }) {
    yield* rememberFolder(folder.id)
    yield* sql`INSERT INTO folders ${
      sql.insert({
        id: folder.id,
        user_id: userId,
        name: folder.name,
        parent_id: folder.parentId,
        query: folder.query ?? null,
        created_at: now,
        updated_at: now
      })
    }`
  })

  const updateFolder = Effect.fnUntraced(function*(id: string, fields: { name?: string; parent_id?: string | null; query?: string | null }) {
    yield* rememberFolder(id)
    yield* sql`UPDATE folders SET ${sql.update({ ...fields, updated_at: now })} WHERE id = ${id} AND user_id = ${userId}`
  })

  /** Puts a folder row back as it was, creating it again if it was deleted. */
  const restoreFolder = Effect.fnUntraced(function*(row: FolderRow) {
    yield* rememberFolder(row.id)
    yield* sql`
      INSERT INTO folders (id, user_id, name, parent_id, query, created_at, updated_at)
      VALUES (${row.id}, ${userId}, ${row.name}, ${row.parent_id}, ${row.query ?? null}, ${row.created_at}, ${now})
      ON CONFLICT (id) DO UPDATE SET name = excluded.name, parent_id = excluded.parent_id, query = excluded.query,
        updated_at = excluded.updated_at
    `
  })

  /** Deletes an empty folder. Callers move its items and subfolders first. */
  const deleteFolder = Effect.fnUntraced(function*(id: string) {
    yield* rememberFolder(id)
    yield* sql`DELETE FROM folders WHERE id = ${id} AND user_id = ${userId}`
  })

  const highlightRow = (id: string) =>
    sql`SELECT id, item_id, quote, prefix, note, created_at FROM highlights WHERE id = ${id} AND user_id = ${userId}`.pipe(
      Effect.flatMap(decodeHighlightRows),
      Effect.map((rows) => rows[0] ?? null)
    )

  const rememberHighlight = Effect.fnUntraced(function*(id: string, itemId: string) {
    highlightItems.add(itemId)
    reworded.add(itemId)
    if (highlights.has(id)) return
    highlights.set(id, yield* highlightRow(id))
  })

  /** Puts a highlight as it's given, making it when it's missing; `null` deletes it. */
  const setHighlight = Effect.fnUntraced(function*(id: string, itemId: string, row: HighlightRow | null) {
    yield* rememberHighlight(id, itemId)
    if (row === null) {
      yield* sql`DELETE FROM highlights WHERE id = ${id} AND user_id = ${userId}`
    } else {
      yield* sql`
        INSERT INTO highlights (id, user_id, item_id, quote, prefix, note, created_at, updated_at)
        VALUES (${row.id}, ${userId}, ${row.item_id}, ${row.quote}, ${row.prefix}, ${row.note}, ${row.created_at}, ${now})
        ON CONFLICT (id) DO UPDATE SET note = excluded.note, quote = excluded.quote, prefix = excluded.prefix, updated_at = excluded.updated_at
      `
    }
    yield* sql`UPDATE items SET updated_at = ${now} WHERE id = ${itemId} AND user_id = ${userId}`
  })

  const plan = (): UndoPlan => ({
    items: [...items].filter(([, fields]) => Object.keys(fields).length > 0).map(([id, fields]) => ({ id, fields })),
    tags: [...tags.values()],
    folders: [...folders].map(([id, row]) => ({ id, row })),
    created: [...created],
    ...(highlights.size === 0 ? {} : { highlights: [...highlights].map(([id, row]) => ({ id, row })) })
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
    setHighlight,
    plan,
    /** Ids of items whose fields, tags or highlights changed, for live updates. */
    changedItems: () => [...new Set([...items.keys(), ...created, ...highlightItems])],
    /** Ids of items the search index has to be rewritten for. */
    rewordedItems: () => [...reworded],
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
  for (const { id, row } of plan.highlights ?? []) {
    // A highlight the change made goes; one it changed or deleted comes back, unless its item is gone for good.
    const [current] = yield* sql<{ item_id: string }>`SELECT item_id FROM highlights WHERE id = ${id} AND user_id = ${recorder.userId}`
    const itemId = row?.item_id ?? current?.item_id
    if (itemId === undefined) continue
    const [item] = yield* sql<{ id: string }>`SELECT id FROM items WHERE id = ${itemId} AND user_id = ${recorder.userId}`
    if (item === undefined) continue
    yield* recorder.setHighlight(id, itemId, row)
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

const actorColumns = (actor: Actor) =>
  actor._tag === "Person"
    ? { actor_kind: "person", client_id: null, client_name: null, source: actor.source }
    : actor._tag === "System"
    ? { actor_kind: "system", client_id: null, client_name: actor.name, source: actor.source }
    : { actor_kind: "agent", client_id: actor.clientId, client_name: actor.clientName, source: actor.source }

/**
 * The one way the library changes: `change` runs a body in one transaction,
 * records it in the activity log with its undo plan, re-indexes what it
 * reworded and tells open tabs.
 */
export const makeChangeRunner = (
  sql: SqlClient.SqlClient,
  events: LibraryEvents["Service"],
  /** Runs after a logged change commits, such as to tell webhooks, with the items it created. */
  afterLog: (
    userId: string,
    activityId: string,
    event: "change" | "undo" | "redo",
    created: ReadonlyArray<string>
  ) => Effect.Effect<void> = () => Effect.void
) => {
  const notify = (userId: string, recorder: Recorder) =>
    Effect.gen(function*() {
      const items = recorder.changedItems()
      if (items.length > 0) yield* events.publish(userId, { kind: "items", ids: items })
      if (recorder.changedFolders().length > 0) {
        yield* events.publish(userId, { kind: "folders", ids: recorder.changedFolders() })
        // A smart folder's search may have changed, so lists of items refresh too.
        if (items.length === 0) yield* events.publish(userId, { kind: "items", ids: [] })
      }
      if (recorder.tagsChanged()) yield* events.publish(userId, { kind: "tags", ids: [] })
    })

  const change = <A, E, R>(
    caller: Caller,
    action: string,
    body: (recorder: Recorder) => Effect.Effect<{ result: A; summary: string; itemIds?: ReadonlyArray<string> }, E, R>,
    options: { undoable?: boolean } = {}
  ) =>
    Effect.gen(function*() {
      const recorder = yield* makeRecorder(caller.userId)
      const { result, summary, itemIds } = yield* body(recorder)
      const plan = recorder.plan()
      const touched = itemIds ?? recorder.changedItems()
      let activityId: string | null = null
      if (!isEmptyPlan(plan) || options.undoable === false) {
        activityId = newId()
        yield* sql`INSERT INTO activity ${
          sql.insert({
            id: activityId,
            user_id: caller.userId,
            ...actorColumns(caller.actor),
            action,
            summary,
            reason: caller.reason ?? null,
            item_ids: JSON.stringify(touched.slice(0, 1000)),
            undo: options.undoable === false ? null : JSON.stringify(plan),
            created_at: recorder.now
          })
        }`
      }
      yield* reindexItems(recorder.rewordedItems())
      const change: ChangeResult = { activityId: options.undoable === false ? null : activityId, summary }
      return { result, change, recorder, logged: activityId }
    }).pipe(
      sql.withTransaction,
      Effect.tap(({ recorder }) => notify(caller.userId, recorder)),
      Effect.tap(({ logged, recorder }) => logged === null ? Effect.void : afterLog(caller.userId, logged, "change", recorder.plan().created)),
      Effect.map(({ result, change }) => ({ result, change })),
      orDie
    )

  /**
   * Undoes or redoes a logged change in place. The row's `undo` then holds the
   * plan that goes back the other way, so undo and redo toggle one entry
   * instead of piling new ones on top.
   */
  const flip = (userId: string, activityId: string, plan: UndoPlan, undone: boolean) =>
    Effect.gen(function*() {
      const recorder = yield* makeRecorder(userId)
      yield* applyPlan(recorder, plan)
      yield* sql`
        UPDATE activity SET undo = ${JSON.stringify(recorder.plan())}, undone_at = ${undone ? recorder.now : null}
        WHERE id = ${activityId} AND user_id = ${userId}
      `
      yield* reindexItems(recorder.rewordedItems())
      return recorder
    }).pipe(
      sql.withTransaction,
      Effect.tap((recorder) => notify(userId, recorder)),
      Effect.tap(() => afterLog(userId, activityId, undone ? "undo" : "redo", [])),
      Effect.asVoid,
      orDie
    )

  return { change, notify, flip }
}

export type ChangeRunner = ReturnType<typeof makeChangeRunner>
