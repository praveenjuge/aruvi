import { Clock, Context, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { BadRequest, Conflict, NotFound } from "@aruvi/api/Errors"
import { decodeRows, newId } from "../Database.ts"
import { type ActivityEntry, type ChangeResult, findFolderByPath, type Folder, folderPaths, type Item, type ItemDetail, type ItemPage, splitFolderPath, TagOrigin, type TagSummary } from "@aruvi/api/domain/Item"
import type { Actor } from "@aruvi/api/domain/User"
import { Ai } from "../ai/Ai.ts"
import { AiSettings } from "../ai/AiSettings.ts"
import { queueAi } from "../ai/Queue.ts"
import { Jobs } from "../jobs/Jobs.ts"
import { applyPlan, isEmptyPlan, type ItemFields, makeRecorder, type Recorder, UndoPlan } from "./Changes.ts"
import { LibraryEvents } from "./Events.ts"
import { selectItems } from "./Rows.ts"
import { parseSearch } from "@aruvi/api/domain/SearchQuery"
import { type QueryVector, type SearchInput, searchItems, toFtsQuery } from "./Search.ts"
import { deleteChunks } from "../ai/Vectors.ts"
import { reindexItems, unindexItems } from "./SearchIndex.ts"
import { normalizeUrl } from "@aruvi/api/urls"

/** Who is changing the library, for whom, and why. */
export interface Caller {
  readonly userId: string
  readonly actor: Actor
  /** The reason an agent gave. Shown in the activity log. */
  readonly reason?: string | undefined
}

export const TRASH_DAYS = 30
const MAX_BULK = 500
const MAX_NOTE = 200_000
const MAX_TITLE = 500

export interface SaveLinkInput {
  readonly url: string
  readonly title?: string | undefined
  readonly note?: string | undefined
  readonly tags?: ReadonlyArray<string> | undefined
  readonly folderId?: string | null | undefined
}

export interface SaveNoteInput {
  readonly title?: string | undefined
  readonly note: string
  readonly tags?: ReadonlyArray<string> | undefined
  readonly folderId?: string | null | undefined
}

/**
 * A change to items. `folderId` takes a folder id or a path such as
 * `work/design`; `null` is the top level. Adding a tag added by AI makes it
 * one of the person's own.
 */
export interface BulkPatch {
  readonly folderId?: string | null | undefined
  readonly addTags?: ReadonlyArray<string> | undefined
  readonly removeTags?: ReadonlyArray<string> | undefined
  readonly archived?: boolean | undefined
}

export interface ItemPatch extends BulkPatch {
  readonly title?: string | undefined
  readonly note?: string | undefined
}

const decodeFolderRows = decodeRows(Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  parent_id: Schema.NullOr(Schema.String),
  created_at: Schema.Finite,
  item_count: Schema.Finite
}))
const decodeTagCounts = decodeRows(Schema.Struct({ name: Schema.String, person_count: Schema.Finite, ai_count: Schema.Finite }))
const decodeTaggedItems = decodeRows(Schema.Struct({ item_id: Schema.String, added_by: TagOrigin }))

/** Tags are lowercase, trimmed and at most 50 characters. */
export const cleanTag = (tag: string) => tag.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 50)
const cleanTags = (tags: ReadonlyArray<string> | undefined) =>
  [...new Set((tags ?? []).map(cleanTag).filter((tag) => tag !== ""))]

const cleanFolderName = (name: string) => name.trim().replace(/\s+/g, " ").slice(0, 100)

const quote = (text: string) => `“${text.length > 60 ? `${text.slice(0, 57)}…` : text}”`
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
const itemLabel = (item: { title: string; url: string | null }) => quote(item.title || item.url || "Untitled")

const actorColumns = (actor: Actor) =>
  actor._tag === "Person"
    ? { actor_kind: "person", client_id: null, client_name: null, source: actor.source }
    : { actor_kind: "agent", client_id: actor.clientId, client_name: actor.clientName, source: actor.source }

export class Library extends Context.Service<Library, {
  readonly saveLink: (caller: Caller, input: SaveLinkInput) => Effect.Effect<
    { item: Item; merged: boolean; change: ChangeResult },
    BadRequest | NotFound
  >
  readonly saveNote: (caller: Caller, input: SaveNoteInput) => Effect.Effect<{ item: Item; change: ChangeResult }, BadRequest | NotFound>
  readonly getItem: (userId: string, id: string) => Effect.Effect<ItemDetail, NotFound>
  readonly getItems: (userId: string, ids: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<Item>>
  readonly search: (userId: string, input: SearchInput) => Effect.Effect<ItemPage, NotFound>
  readonly updateItem: (caller: Caller, id: string, patch: ItemPatch) => Effect.Effect<{ item: Item; change: ChangeResult }, BadRequest | NotFound>
  readonly updateItems: (caller: Caller, ids: ReadonlyArray<string>, patch: BulkPatch) => Effect.Effect<ChangeResult, BadRequest | NotFound>
  readonly trashItems: (caller: Caller, ids: ReadonlyArray<string>) => Effect.Effect<ChangeResult, BadRequest | NotFound>
  readonly restoreItems: (caller: Caller, ids: ReadonlyArray<string>) => Effect.Effect<ChangeResult, BadRequest | NotFound>
  readonly deleteForever: (caller: Caller, ids: ReadonlyArray<string>) => Effect.Effect<ChangeResult, BadRequest | NotFound>
  readonly emptyTrash: (caller: Caller) => Effect.Effect<ChangeResult>
  readonly purgeExpiredTrash: Effect.Effect<number>
  readonly listFolders: (userId: string) => Effect.Effect<ReadonlyArray<Folder>>
  /**
   * Turns a folder id or a path such as `work/design` into the folder's id.
   * An empty path or `/` is the top level, `null`; `undefined` stays as it is.
   */
  readonly resolveFolder: (userId: string, ref: string | null | undefined) => Effect.Effect<string | null | undefined, NotFound>
  /** Makes a folder. A name such as `work/design` makes the missing parents too. */
  readonly createFolder: (caller: Caller, input: { name: string; parentId?: string | null | undefined }) => Effect.Effect<{ folder: Folder; change: ChangeResult }, BadRequest | NotFound | Conflict>
  readonly updateFolder: (caller: Caller, id: string, input: { name?: string | undefined; parentId?: string | null | undefined }) => Effect.Effect<{ folder: Folder; change: ChangeResult }, BadRequest | NotFound | Conflict>
  readonly deleteFolder: (caller: Caller, id: string) => Effect.Effect<ChangeResult, NotFound>
  readonly listTags: (userId: string) => Effect.Effect<ReadonlyArray<TagSummary>>
  readonly promoteTag: (caller: Caller, name: string) => Effect.Effect<ChangeResult, NotFound>
  readonly renameTag: (caller: Caller, from: string, to: string) => Effect.Effect<ChangeResult, BadRequest | NotFound>
  readonly deleteTag: (caller: Caller, name: string) => Effect.Effect<ChangeResult, NotFound>
  /** Adds tags by AI to an item. Used by the enrichment job. */
  readonly addAiTags: (userId: string, itemId: string, tags: ReadonlyArray<string>) => Effect.Effect<void>
  readonly listActivity: (userId: string, input: { offset?: number | undefined; limit?: number | undefined }) => Effect.Effect<{ entries: ReadonlyArray<ActivityEntry>; nextOffset: number | null }>
  readonly undo: (caller: Caller, activityId: string) => Effect.Effect<ChangeResult, BadRequest | NotFound>
  /**
   * Runs a change through the activity log with its undo plan, for services
   * built on the library such as file uploads.
   */
  readonly runChange: <A, E>(
    caller: Caller,
    action: string,
    body: (recorder: Recorder) => Effect.Effect<{ result: A; summary: string }, E, SqlClient.SqlClient>
  ) => Effect.Effect<{ result: A; change: ChangeResult }, Exclude<E, { readonly _tag: "SqlError" }>>
  /** Re-indexes items and tells open tabs, after a background job changed them. */
  readonly itemsChanged: (userId: string, ids: ReadonlyArray<string>) => Effect.Effect<void>
}>()("aruvi/Library") {
  static readonly layer = Layer.effect(Library, Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const events = yield* LibraryEvents
    const jobs = yield* Jobs
    const aiSettings = yield* AiSettings
    const ai = yield* Ai
    const queue = (userId: string, itemId: string, type: string, kinds?: Parameters<typeof queueAi>[3]) =>
      queueAi(userId, itemId, type, kinds).pipe(
        Effect.provideService(AiSettings, aiSettings),
        Effect.provideService(Jobs, jobs)
      )

    // Recent query embeddings, so typing and paging don't ask the provider again.
    const queryVectors = new Map<string, ReadonlyArray<number>>()
    /** The query's embedding when the library has embeddings, else nothing. Never fails. */
    const embedQuery = (userId: string, query: string): Effect.Effect<QueryVector | undefined> =>
      Effect.gen(function*() {
        const words = parseSearch(query).words
        if (toFtsQuery(words) === "") return undefined
        const resolved = yield* aiSettings.effective(userId)
        if (resolved === undefined || resolved.embedding === null || !resolved.jobs.embeddings) return undefined
        const text = words.join(" ").replace(/"/g, "")
        const key = `${resolved.embedding.provider}|${resolved.embedding.baseUrl}|${resolved.embedding.model}|${text}`
        const cached = queryVectors.get(key)
        if (cached !== undefined) return { model: resolved.embedding.model, vector: cached }
        const [vector] = yield* ai.embed(resolved, [text]).pipe(Effect.timeout("4 seconds"))
        if (vector === undefined) return undefined
        if (queryVectors.size >= 500) queryVectors.delete(queryVectors.keys().next().value!)
        queryVectors.set(key, vector)
        return { model: resolved.embedding.model, vector }
      }).pipe(
        Effect.catchCause((cause) => Effect.logDebug("Searching by keywords only", cause).pipe(Effect.as(undefined)))
      )

    const orDie = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.catchTag(effect as Effect.Effect<A, E | { readonly _tag: "SqlError" }, R>, "SqlError", (error) => Effect.die(error)) as Effect.Effect<A, Exclude<E, { readonly _tag: "SqlError" }>, R>

    const notify = (userId: string, recorder: Recorder) =>
      Effect.gen(function*() {
        const items = recorder.changedItems()
        if (items.length > 0) yield* events.publish(userId, { kind: "items", ids: items })
        if (recorder.changedFolders().length > 0) yield* events.publish(userId, { kind: "folders", ids: recorder.changedFolders() })
        if (recorder.tagsChanged()) yield* events.publish(userId, { kind: "tags", ids: [] })
      })

    /**
     * Runs a change in one transaction, records it in the activity log with its
     * undo plan, re-indexes what it touched and tells open tabs.
     */
    const change = <A, E, R>(
      caller: Caller,
      action: string,
      body: (recorder: Recorder) => Effect.Effect<{ result: A; summary: string; itemIds?: ReadonlyArray<string> }, E, R>,
      options: { undoable?: boolean; undoOf?: string } = {}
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
              undo_of: options.undoOf ?? null,
              created_at: recorder.now
            })
          }`
        }
        yield* reindexItems(recorder.changedItems())
        return { result, change: { activityId: options.undoable === false ? null : activityId, summary }, recorder }
      }).pipe(
        sql.withTransaction,
        Effect.tap(({ recorder }) => notify(caller.userId, recorder)),
        Effect.map(({ result, change }) => ({ result, change })),
        orDie
      )

    /**
     * Turns a short id, the last 8 characters of an id as the CLI shows them,
     * into the full id. Anything else passes through unchanged.
     */
    const fullId = Effect.fnUntraced(function*(table: "items" | "activity", userId: string, id: string) {
      if (!/^[0-9a-f]{8}$/i.test(id)) return id
      const rows = yield* orDie(sql<{ id: string }>`
        SELECT id FROM ${sql(table)} WHERE user_id = ${userId} AND id LIKE ${`%-____${id.toLowerCase()}`} LIMIT 2
      `)
      if (rows.length > 1) return yield* new NotFound({ message: `More than one ${table === "items" ? "item" : "change"} ends in ${id}. Use the full id.` })
      return rows[0]?.id ?? id
    })

    const requireItems = Effect.fnUntraced(function*(userId: string, shortOrFullIds: ReadonlyArray<string>) {
      const ids = yield* Effect.forEach(shortOrFullIds, (id) => fullId("items", userId, id))
      const unique = [...new Set(ids)]
      if (unique.length === 0) return yield* new BadRequest({ message: "Choose at least one item." })
      if (unique.length > MAX_BULK) return yield* new BadRequest({ message: `At most ${MAX_BULK} items at a time.` })
      const items = yield* orDie(selectItems(userId, unique))
      if (items.length !== unique.length) return yield* new NotFound({ message: "Some of those items don't exist." })
      return items
    })

    const resolveFolder = Effect.fnUntraced(function*(userId: string, ref: string | null | undefined) {
      if (ref === undefined || ref === null) return ref
      if (splitFolderPath(ref).length === 0) return null
      const folders = yield* listFolders(userId)
      const found = folders.some((folder) => folder.id === ref) ? ref : findFolderByPath(folders, ref)
      if (found === undefined) return yield* new NotFound({ message: `There's no folder called ${quote(ref)}.` })
      return found
    })

    const setTags = Effect.fnUntraced(function*(recorder: Recorder, itemId: string, addTags: ReadonlyArray<string>, removeTags: ReadonlyArray<string>) {
      for (const tag of addTags) yield* recorder.setTag(itemId, tag, "person")
      for (const tag of removeTags) yield* recorder.setTag(itemId, tag, null)
    })

    const loadOne = (userId: string, id: string) =>
      fullId("items", userId, id).pipe(
        Effect.flatMap((full) => orDie(selectItems(userId, [full]))),
        Effect.flatMap(([item]) => item === undefined ? Effect.fail(new NotFound({ message: "That item doesn't exist." })) : Effect.succeed(item))
      )

    const checkText = (input: { title?: string | undefined; note?: string | undefined }) =>
      (input.title?.length ?? 0) > MAX_TITLE
        ? Effect.fail(new BadRequest({ message: `Titles can be at most ${MAX_TITLE} characters.` }))
        : (input.note?.length ?? 0) > MAX_NOTE
        ? Effect.fail(new BadRequest({ message: "That note is too long." }))
        : Effect.void

    const saveLink = Effect.fn("Library.saveLink")(function*(caller: Caller, input: SaveLinkInput) {
      const normalized = normalizeUrl(input.url)
      if (normalized === undefined) return yield* new BadRequest({ message: "That doesn't look like a web address." })
      yield* checkText(input)
      const folderId = yield* resolveFolder(caller.userId, input.folderId)
      const [existing] = yield* orDie(
        sql<{ id: string; title: string; note: string }>`SELECT id, title, note FROM items WHERE user_id = ${caller.userId} AND url_key = ${normalized.key}`
      )
      const note = input.note?.trim() ?? ""
      const title = input.title?.trim() ?? ""
      const { result, change: changeResult } = yield* change(caller, existing === undefined ? "save" : "merge", (recorder) =>
        Effect.gen(function*() {
          const id = existing?.id ?? newId()
          if (existing === undefined) {
            yield* recorder.insertItem({
              id,
              type: "link",
              url: normalized.url,
              urlKey: normalized.key,
              title,
              note,
              folderId: folderId ?? null,
              source: caller.actor.source
            })
          } else {
            // Saving a page again moves it to the top and keeps both notes.
            const fields: { -readonly [K in keyof ItemFields]: ItemFields[K] } = {
              saved_at: yield* recorder.nextSavedAt(),
              state: "active",
              trashed_at: null
            }
            if (note !== "" && !existing.note.includes(note)) fields.note = existing.note === "" ? note : `${existing.note}\n\n${note}`
            if (title !== "" && existing.title === "") fields.title = title
            if (folderId !== undefined) fields.folder_id = folderId
            yield* recorder.updateItem(id, fields)
          }
          for (const tag of cleanTags(input.tags)) yield* recorder.setTag(id, tag, "person")
          const label = quote(title || existing?.title || normalized.url)
          return {
            result: { id, merged: existing !== undefined },
            summary: existing === undefined ? `Saved ${label}` : `Saved ${label} again`
          }
        }))
      if (!result.merged) yield* jobs.fetchLink({ userId: caller.userId, itemId: result.id })
      const item = yield* loadOne(caller.userId, result.id)
      return { item, merged: result.merged, change: changeResult }
    })

    const saveNote = Effect.fn("Library.saveNote")(function*(caller: Caller, input: SaveNoteInput) {
      if (input.note.trim() === "" && (input.title ?? "").trim() === "") {
        return yield* new BadRequest({ message: "A note needs some text." })
      }
      yield* checkText(input)
      const folderId = yield* resolveFolder(caller.userId, input.folderId)
      const { result, change: changeResult } = yield* change(caller, "save", (recorder) =>
        Effect.gen(function*() {
          const id = newId()
          const title = input.title?.trim() || firstLine(input.note)
          yield* recorder.insertItem({
            id,
            type: "note",
            url: null,
            urlKey: null,
            title,
            note: input.note,
            folderId: folderId ?? null,
            source: caller.actor.source
          })
          for (const tag of cleanTags(input.tags)) yield* recorder.setTag(id, tag, "person")
          return { result: id, summary: `Saved the note ${quote(title)}` }
        }))
      yield* queue(caller.userId, result, "note")
      return { item: yield* loadOne(caller.userId, result), change: changeResult }
    })

    const getItem = Effect.fn("Library.getItem")(function*(userId: string, id: string) {
      const item = yield* loadOne(userId, id)
      const [content] = yield* orDie(sql<{ markdown: string | null }>`SELECT markdown FROM item_content WHERE item_id = ${item.id}`)
      const folderPath = item.folderId === null ? undefined : folderPaths(yield* listFolders(userId)).get(item.folderId)
      return { ...item, folderPath: folderPath?.join("/") ?? null, content: content?.markdown ?? null } satisfies ItemDetail
    })

    const updateItem = Effect.fn("Library.updateItem")(function*(caller: Caller, shortOrFullId: string, patch: ItemPatch) {
      const item = yield* loadOne(caller.userId, shortOrFullId)
      const id = item.id
      yield* checkText(patch)
      const folderId = yield* resolveFolder(caller.userId, patch.folderId)
      const { change: changeResult } = yield* change(caller, "update", (recorder) =>
        Effect.gen(function*() {
          const fields: { -readonly [K in keyof ItemFields]: ItemFields[K] } = {}
          if (patch.title !== undefined) fields.title = patch.title.trim()
          if (patch.note !== undefined) fields.note = patch.note
          if (folderId !== undefined) fields.folder_id = folderId
          if (patch.archived !== undefined && item.state !== "trashed") fields.state = patch.archived ? "archived" : "active"
          yield* recorder.updateItem(id, fields)
          yield* setTags(recorder, id, cleanTags(patch.addTags), cleanTags(patch.removeTags))
          return { result: undefined, summary: describeUpdate(item, patch) }
        }))
      if (patch.note !== undefined && item.type === "note") yield* queue(caller.userId, id, item.type)
      else if (patch.note !== undefined || patch.title !== undefined) yield* queue(caller.userId, id, item.type, ["embed"])
      return { item: yield* loadOne(caller.userId, id), change: changeResult }
    })

    const folderName = (userId: string, id: string | null | undefined) =>
      id === null || id === undefined
        ? Effect.succeed("no folder")
        : orDie(sql<{ name: string }>`SELECT name FROM folders WHERE id = ${id} AND user_id = ${userId}`).pipe(
          Effect.map(([row]) => quote(row?.name ?? "folder"))
        )

    const updateItems = Effect.fn("Library.updateItems")(function*(caller: Caller, ids: ReadonlyArray<string>, patch: BulkPatch) {
      const items = yield* requireItems(caller.userId, ids)
      const folderId = yield* resolveFolder(caller.userId, patch.folderId)
      const addTags = cleanTags(patch.addTags)
      const removeTags = cleanTags(patch.removeTags)
      const target = yield* folderName(caller.userId, folderId)
      const { change: result } = yield* change(caller, "update", (recorder) =>
        Effect.gen(function*() {
          for (const item of items) {
            const fields: { -readonly [K in keyof ItemFields]: ItemFields[K] } = {}
            if (folderId !== undefined) fields.folder_id = folderId
            if (patch.archived !== undefined && item.state !== "trashed") fields.state = patch.archived ? "archived" : "active"
            yield* recorder.updateItem(item.id, fields)
            yield* setTags(recorder, item.id, addTags, removeTags)
          }
          const what = items.length === 1 ? itemLabel(items[0]!) : plural(items.length, "item")
          const parts = [
            folderId !== undefined ? `Moved ${what} to ${target}` : undefined,
            addTags.length > 0 ? `Tagged ${what} ${addTags.join(", ")}` : undefined,
            removeTags.length > 0 ? `Removed ${removeTags.join(", ")} from ${what}` : undefined,
            patch.archived === true ? `Archived ${what}` : patch.archived === false ? `Unarchived ${what}` : undefined
          ].filter((part) => part !== undefined)
          return { result: undefined, summary: parts.join(". ") || `Changed ${what}` }
        }))
      return result
    })

    const setState = (action: string, describe: (what: string) => string, state: "active" | "trashed") =>
      Effect.fnUntraced(function*(caller: Caller, ids: ReadonlyArray<string>) {
        const items = yield* requireItems(caller.userId, ids)
        const { change: result } = yield* change(caller, action, (recorder) =>
          Effect.gen(function*() {
            for (const item of items) {
              yield* recorder.updateItem(item.id, { state, trashed_at: state === "trashed" ? recorder.now : null })
            }
            return { result: undefined, summary: describe(items.length === 1 ? itemLabel(items[0]!) : plural(items.length, "item")) }
          }))
        return result
      })

    /** Deletes items and their content for good. Files are removed by the purge job. */
    const deleteRows = (userId: string, ids: ReadonlyArray<string>) =>
      Effect.gen(function*() {
        if (ids.length === 0) return
        yield* unindexItems(ids)
        yield* deleteChunks(ids)
        yield* sql`DELETE FROM items WHERE user_id = ${userId} AND ${sql.in("id", ids)}`
      })

    const deleteForever = Effect.fn("Library.deleteForever")(function*(caller: Caller, ids: ReadonlyArray<string>) {
      const items = yield* requireItems(caller.userId, ids)
      if (items.some((item) => item.state !== "trashed")) {
        return yield* new BadRequest({ message: "Only items in the trash can be deleted for good." })
      }
      const { change: result } = yield* change(caller, "delete", () =>
        deleteRows(caller.userId, items.map((item) => item.id)).pipe(
          Effect.as({
            result: undefined,
            summary: `Deleted ${items.length === 1 ? itemLabel(items[0]!) : plural(items.length, "item")} for good`,
            itemIds: items.map((item) => item.id)
          })
        ), { undoable: false })
      yield* events.publish(caller.userId, { kind: "items", ids: items.map((item) => item.id) })
      return result
    })

    const emptyTrash = Effect.fn("Library.emptyTrash")(function*(caller: Caller) {
      const rows = yield* orDie(sql<{ id: string }>`SELECT id FROM items WHERE user_id = ${caller.userId} AND state = 'trashed'`)
      if (rows.length === 0) return { activityId: null, summary: "The trash is already empty" }
      const ids = rows.map((row) => row.id)
      const { change: result } = yield* change(caller, "delete", () =>
        deleteRows(caller.userId, ids).pipe(
          Effect.as({ result: undefined, summary: `Emptied the trash (${plural(ids.length, "item")})`, itemIds: ids })
        ), { undoable: false })
      yield* events.publish(caller.userId, { kind: "items", ids })
      return result
    })

    const purgeExpiredTrash = Effect.gen(function*() {
      const cutoff = (yield* Clock.currentTimeMillis) - TRASH_DAYS * 24 * 60 * 60 * 1000
      const rows = yield* orDie(sql<{ id: string; user_id: string }>`
        SELECT id, user_id FROM items WHERE state = 'trashed' AND trashed_at < ${cutoff}
      `)
      const byUser = Map.groupBy(rows, (row) => row.user_id)
      for (const [userId, items] of byUser) {
        const ids = items.map((row) => row.id)
        yield* change({ userId, actor: { _tag: "Person", source: "web" } }, "purge", () =>
          deleteRows(userId, ids).pipe(
            Effect.as({ result: undefined, summary: `Removed ${plural(ids.length, "item")} after ${TRASH_DAYS} days in the trash`, itemIds: ids })
          ), { undoable: false }).pipe(
            Effect.andThen(sql`UPDATE activity SET actor_kind = 'system' WHERE user_id = ${userId} AND action = 'purge' AND actor_kind = 'person'`),
            orDie
          )
        yield* events.publish(userId, { kind: "items", ids })
      }
      return rows.length
    })

    const listFolders = Effect.fn("Library.listFolders")(function*(userId: string) {
      const rows = yield* orDie(sql`
        SELECT f.id, f.name, f.parent_id, f.created_at,
          (SELECT COUNT(*) FROM items i WHERE i.folder_id = f.id AND i.state = 'active') AS item_count
        FROM folders f WHERE f.user_id = ${userId} ORDER BY f.name COLLATE NOCASE
      `).pipe(Effect.flatMap(decodeFolderRows))
      return rows.map((row): Folder => ({
        id: row.id,
        name: row.name,
        parentId: row.parent_id,
        itemCount: row.item_count,
        createdAt: row.created_at
      }))
    })

    const checkFolderName = Effect.fnUntraced(function*(userId: string, name: string, parentId: string | null, exceptId?: string) {
      if (name === "") return yield* new BadRequest({ message: "A folder needs a name." })
      if (name.includes("/")) return yield* new BadRequest({ message: "Folder names can't have a / in them." })
      const clash = yield* orDie(sql<{ id: string }>`
        SELECT id FROM folders WHERE user_id = ${userId} AND name = ${name} COLLATE NOCASE
          AND parent_id IS ${parentId} AND id != ${exceptId ?? ""}
      `)
      if (clash.length > 0) return yield* new Conflict({ message: `There's already a folder called ${quote(name)} here.` })
    })

    const getFolder = (userId: string, id: string) =>
      listFolders(userId).pipe(
        Effect.flatMap((folders) => {
          const folder = folders.find((f) => f.id === id)
          return folder === undefined ? Effect.fail(new NotFound({ message: "That folder doesn't exist." })) : Effect.succeed(folder)
        })
      )

    const createFolder = Effect.fn("Library.createFolder")(function*(caller: Caller, input: { name: string; parentId?: string | null | undefined }) {
      const names = splitFolderPath(input.name).map(cleanFolderName)
      const last = names.pop()
      if (last === undefined) return yield* new BadRequest({ message: "A folder needs a name." })
      const folders = yield* listFolders(caller.userId)
      // Parents that already exist are used as they are; the rest are made with the folder, in one change.
      let parentId = (yield* resolveFolder(caller.userId, input.parentId)) ?? null
      const missing: Array<string> = []
      for (const name of names) {
        const existing = missing.length > 0
          ? undefined
          : folders.find((folder) => folder.parentId === parentId && folder.name.toLowerCase() === name.toLowerCase())
        if (existing !== undefined) parentId = existing.id
        else missing.push(name)
      }
      if (missing.length === 0) yield* checkFolderName(caller.userId, last, parentId)
      const id = newId()
      const { change: result } = yield* change(caller, "create-folder", (recorder) =>
        Effect.gen(function*() {
          let parent = parentId
          for (const name of missing) {
            const made = newId()
            yield* recorder.insertFolder({ id: made, name, parentId: parent })
            parent = made
          }
          yield* recorder.insertFolder({ id, name: last, parentId: parent })
          return { result: undefined, summary: `Created the folder ${quote([...missing, last].join("/"))}` }
        }))
      return { folder: yield* getFolder(caller.userId, id), change: result }
    })

    const descendants = (userId: string, id: string) =>
      orDie(sql<{ id: string }>`
        WITH RECURSIVE tree(id) AS (
          SELECT id FROM folders WHERE id = ${id} AND user_id = ${userId}
          UNION ALL SELECT f.id FROM folders f JOIN tree ON f.parent_id = tree.id
        ) SELECT id FROM tree
      `).pipe(Effect.map((rows) => new Set(rows.map((row) => row.id))))

    const updateFolder = Effect.fn("Library.updateFolder")(function*(caller: Caller, id: string, input: { name?: string | undefined; parentId?: string | null | undefined }) {
      const folder = yield* getFolder(caller.userId, id)
      const name = input.name === undefined ? folder.name : cleanFolderName(input.name)
      const parentId = input.parentId === undefined ? folder.parentId : (yield* resolveFolder(caller.userId, input.parentId)) ?? null
      if (parentId !== null && (yield* descendants(caller.userId, id)).has(parentId)) {
        return yield* new BadRequest({ message: "A folder can't go inside itself." })
      }
      yield* checkFolderName(caller.userId, name, parentId, id)
      const target = yield* folderName(caller.userId, parentId)
      const { change: result } = yield* change(caller, "update-folder", (recorder) =>
        recorder.updateFolder(id, { name, parent_id: parentId }).pipe(
          Effect.as({
            result: undefined,
            summary: name !== folder.name
              ? `Renamed the folder ${quote(folder.name)} to ${quote(name)}`
              : `Moved the folder ${quote(folder.name)} into ${parentId === null ? "the top level" : target}`
          })
        ))
      return { folder: yield* getFolder(caller.userId, id), change: result }
    })

    const deleteFolder = Effect.fn("Library.deleteFolder")(function*(caller: Caller, id: string) {
      const folder = yield* getFolder(caller.userId, id)
      const { change: result } = yield* change(caller, "delete-folder", (recorder) =>
        Effect.gen(function*() {
          // Its items and subfolders move up one level, so nothing is lost.
          const items = yield* sql<{ id: string }>`SELECT id FROM items WHERE folder_id = ${id} AND user_id = ${caller.userId}`
          for (const item of items) yield* recorder.updateItem(item.id, { folder_id: folder.parentId })
          const children = yield* sql<{ id: string }>`SELECT id FROM folders WHERE parent_id = ${id} AND user_id = ${caller.userId}`
          for (const child of children) yield* recorder.updateFolder(child.id, { parent_id: folder.parentId })
          yield* recorder.deleteFolder(id)
          return { result: undefined, summary: `Deleted the folder ${quote(folder.name)}` }
        }))
      return result
    })

    const listTags = Effect.fn("Library.listTags")(function*(userId: string) {
      return yield* orDie(sql`
        SELECT t.name,
          SUM(CASE WHEN it.added_by = 'person' THEN 1 ELSE 0 END) AS person_count,
          SUM(CASE WHEN it.added_by = 'ai' THEN 1 ELSE 0 END) AS ai_count
        FROM tags t JOIN item_tags it ON it.tag_id = t.id JOIN items i ON i.id = it.item_id
        WHERE t.user_id = ${userId} AND i.state != 'trashed'
        GROUP BY t.id ORDER BY t.name
      `).pipe(Effect.flatMap(decodeTagCounts), Effect.map((rows) => rows.map((row): TagSummary => ({ name: row.name, personCount: row.person_count, aiCount: row.ai_count }))))
    })

    const taggedItems = (userId: string, name: string) =>
      orDie(sql`
        SELECT it.item_id, it.added_by FROM item_tags it JOIN tags t ON t.id = it.tag_id
        WHERE t.user_id = ${userId} AND t.name = ${name}
      `).pipe(
        Effect.flatMap(decodeTaggedItems),
        Effect.filterOrFail((rows) => rows.length > 0, () => new NotFound({ message: `There's no tag called ${quote(name)}.` }))
      )

    const promoteTag = Effect.fn("Library.promoteTag")(function*(caller: Caller, name: string) {
      const tag = cleanTag(name)
      const rows = yield* taggedItems(caller.userId, tag)
      const { change: result } = yield* change(caller, "promote-tag", (recorder) =>
        Effect.gen(function*() {
          for (const row of rows) if (row.added_by === "ai") yield* recorder.setTag(row.item_id, tag, "person")
          return { result: undefined, summary: `Made ${quote(tag)} one of your tags` }
        }))
      return result
    })

    const renameTag = Effect.fn("Library.renameTag")(function*(caller: Caller, from: string, to: string) {
      const source = cleanTag(from)
      const target = cleanTag(to)
      if (target === "") return yield* new BadRequest({ message: "A tag needs a name." })
      const rows = yield* taggedItems(caller.userId, source)
      if (source === target) return { activityId: null, summary: "Nothing changed" }
      // Merging into a tag an item already has: it stays the person's own if either one was.
      const existing = yield* orDie(sql`
        SELECT it.item_id, it.added_by FROM item_tags it JOIN tags t ON t.id = it.tag_id
        WHERE t.user_id = ${caller.userId} AND t.name = ${target}
      `).pipe(Effect.flatMap(decodeTaggedItems))
      const ownTarget = new Set(existing.filter((row) => row.added_by === "person").map((row) => row.item_id))
      const { change: result } = yield* change(caller, "rename-tag", (recorder) =>
        Effect.gen(function*() {
          for (const row of rows) {
            yield* recorder.setTag(row.item_id, target, ownTarget.has(row.item_id) ? "person" : row.added_by)
            yield* recorder.setTag(row.item_id, source, null)
          }
          return { result: undefined, summary: `Renamed the tag ${quote(source)} to ${quote(target)}` }
        }))
      return result
    })

    const deleteTag = Effect.fn("Library.deleteTag")(function*(caller: Caller, name: string) {
      const tag = cleanTag(name)
      const rows = yield* taggedItems(caller.userId, tag)
      const { change: result } = yield* change(caller, "delete-tag", (recorder) =>
        Effect.gen(function*() {
          for (const row of rows) yield* recorder.setTag(row.item_id, tag, null)
          return { result: undefined, summary: `Removed the tag ${quote(tag)} from ${plural(rows.length, "item")}` }
        }))
      return result
    })

    const addAiTags = Effect.fn("Library.addAiTags")(function*(userId: string, itemId: string, names: ReadonlyArray<string>) {
      yield* Effect.gen(function*() {
        const recorder = yield* makeRecorder(userId)
        const [item] = yield* selectItems(userId, [itemId])
        if (item === undefined) return
        for (const name of cleanTags(names)) {
          if (!item.tags.some((tag) => tag.name === name)) yield* recorder.setTag(itemId, name, "ai")
        }
        yield* reindexItems([itemId])
        return recorder
      }).pipe(
        sql.withTransaction,
        Effect.tap((recorder) => recorder === undefined ? Effect.void : notify(userId, recorder)),
        orDie
      )
    })

    const ActivityRow = Schema.Struct({
      id: Schema.String,
      actor_kind: Schema.Literals(["person", "agent", "system"]),
      client_name: Schema.NullOr(Schema.String),
      source: Schema.String,
      action: Schema.String,
      summary: Schema.String,
      reason: Schema.NullOr(Schema.String),
      item_ids: Schema.fromJsonString(Schema.Array(Schema.String)),
      undo: Schema.NullOr(Schema.String),
      undone_at: Schema.NullOr(Schema.Finite),
      created_at: Schema.Finite
    })

    const listActivity = Effect.fn("Library.listActivity")(function*(userId: string, input: { offset?: number | undefined; limit?: number | undefined }) {
      const limit = Math.min(Math.max(input.limit ?? 50, 1), 200)
      const offset = Math.max(input.offset ?? 0, 0)
      const rows = yield* orDie(sql`
        SELECT id, actor_kind, client_name, source, action, summary, reason, item_ids, undo, undone_at, created_at
        FROM activity WHERE user_id = ${userId} ORDER BY created_at DESC, id DESC LIMIT ${limit + 1} OFFSET ${offset}
      `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(ActivityRow))), Effect.orDie))
      return {
        entries: rows.slice(0, limit).map((row): ActivityEntry => ({
          id: row.id,
          actorKind: row.actor_kind,
          clientName: row.client_name,
          source: row.source,
          action: row.action,
          summary: row.summary,
          reason: row.reason,
          itemIds: row.item_ids,
          canUndo: row.undo !== null && row.undone_at === null,
          undoneAt: row.undone_at,
          createdAt: row.created_at
        })),
        nextOffset: rows.length > limit ? offset + limit : null
      }
    })

    const undo = Effect.fn("Library.undo")(function*(caller: Caller, shortOrFullId: string) {
      const activityId = yield* fullId("activity", caller.userId, shortOrFullId)
      const [row] = yield* orDie(sql<{ summary: string; undo: string | null; undone_at: number | null }>`
        SELECT summary, undo, undone_at FROM activity WHERE id = ${activityId} AND user_id = ${caller.userId}
      `)
      if (row === undefined) return yield* new NotFound({ message: "That change isn't in your activity log." })
      if (row.undo === null) return yield* new BadRequest({ message: "That change can't be undone." })
      if (row.undone_at !== null) return yield* new BadRequest({ message: "That change was already undone." })
      const plan = yield* Schema.decodeEffect(Schema.fromJsonString(UndoPlan))(row.undo).pipe(Effect.orDie)
      const { change: result } = yield* change(caller, "undo", (recorder) =>
        Effect.gen(function*() {
          yield* applyPlan(recorder, plan)
          yield* sql`UPDATE activity SET undone_at = ${recorder.now} WHERE id = ${activityId}`
          return { result: undefined, summary: `Undid: ${row.summary}` }
        }), { undoOf: activityId })
      return result
    })

    /** Each `folder:` filter as the folders it names: a folder whose path ends with it, such as `design` or `work/design`. */
    const folderFilterRoots = (folders: ReadonlyArray<Folder>, filters: ReadonlyArray<string>) => {
      const paths = [...folderPaths(folders)].map(([id, names]) => [id, names.map((name) => name.toLowerCase())] as const)
      return filters.map((filter) => {
        const wanted = splitFolderPath(filter.toLowerCase())
        return paths
          .filter(([, names]) => wanted.length > 0 && wanted.every((name, i) => names[names.length - wanted.length + i] === name))
          .map(([id]) => id)
      })
    }

    const search = Effect.fn("Library.search")(function*(userId: string, input: SearchInput) {
      const folderId = yield* resolveFolder(userId, input.folderId)
      const filters = parseSearch(input.query).folders
      const folderRoots = filters.length === 0 ? undefined : folderFilterRoots(yield* listFolders(userId), filters)
      const semantic = yield* embedQuery(userId, input.query)
      return yield* searchItems(userId, { ...input, folderId, folderRoots }, semantic).pipe(Effect.orDie)
    })

    const itemsChanged = (userId: string, ids: ReadonlyArray<string>) =>
      reindexItems(ids).pipe(Effect.andThen(events.publish(userId, { kind: "items", ids })), orDie)

    // Helpers read the SQL client from context, so provide the one captured here.
    const p = <Args extends ReadonlyArray<any>, A, E>(
      f: (...args: Args) => Effect.Effect<A, E, SqlClient.SqlClient>
    ) => (...args: Args) => Effect.provideService(f(...args), SqlClient.SqlClient, sql)

    return Library.of({
      saveLink: p(saveLink),
      saveNote: p(saveNote),
      getItem: p(getItem),
      getItems: p((userId: string, ids: ReadonlyArray<string>) => orDie(selectItems(userId, ids))),
      search: p(search),
      updateItem: p(updateItem),
      updateItems: p(updateItems),
      trashItems: p(setState("trash", (what) => `Moved ${what} to the trash`, "trashed")),
      restoreItems: p(setState("restore", (what) => `Restored ${what}`, "active")),
      deleteForever: p(deleteForever),
      emptyTrash: p(emptyTrash),
      purgeExpiredTrash: Effect.provideService(purgeExpiredTrash, SqlClient.SqlClient, sql),
      listFolders: p(listFolders),
      resolveFolder: p(resolveFolder),
      createFolder: p(createFolder),
      updateFolder: p(updateFolder),
      deleteFolder: p(deleteFolder),
      listTags: p(listTags),
      promoteTag: p(promoteTag),
      renameTag: p(renameTag),
      deleteTag: p(deleteTag),
      addAiTags: p(addAiTags),
      listActivity: p(listActivity),
      undo: p(undo),
      itemsChanged: p(itemsChanged),
      runChange: (caller, action, body) => Effect.provideService(change(caller, action, body), SqlClient.SqlClient, sql)
    })
  }))
}

const firstLine = (text: string) => {
  const line = text.trim().split("\n")[0]?.replace(/^#+\s*/, "").trim() ?? ""
  return line.length > 80 ? `${line.slice(0, 77)}…` : line || "Untitled note"
}

const describeUpdate = (item: Item, patch: ItemPatch) => {
  const label = itemLabel(item)
  const changed = Object.entries(patch).filter(([, value]) => value !== undefined).map(([key]) => key)
  const only = (...keys: Array<string>) => changed.length > 0 && changed.every((key) => keys.includes(key))
  if (patch.archived === true) return `Archived ${label}`
  if (patch.archived === false) return `Unarchived ${label}`
  if (only("folderId")) return `Moved ${label}`
  if (only("addTags", "removeTags")) return `Changed the tags on ${label}`
  if (only("note")) return `Edited the note on ${label}`
  if (patch.title !== undefined && only("title")) return `Renamed ${label} to ${quote(patch.title.trim())}`
  return `Edited ${label}`
}
