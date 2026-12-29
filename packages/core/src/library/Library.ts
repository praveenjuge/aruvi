import { itemSource } from "@aruvi/api/domain/User"
import { Clock, Context, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { BadRequest, Conflict, NotFound } from "@aruvi/api/Errors"
import { decodeRows, inList, newId } from "../Database.ts"
import { type ActivityEntry, type ChangeResult, type Folder, folderPaths, type Highlight, type HighlightPage, type Item, type ItemDetail, type ItemPage, MAX_IDS, type TagCleanup, type TagSummary } from "@aruvi/api/domain/Item"
import { Ai } from "../ai/Ai.ts"
import { AiSettings } from "../ai/AiSettings.ts"
import { queueAi } from "../ai/Queue.ts"
import { EMBEDDING_MODEL } from "../ai/WorkersAi.ts"
import { queueWebhooks } from "../hooks/Queue.ts"
import { queueRules } from "../rules/Queue.ts"
import { Jobs } from "../jobs/Jobs.ts"
import { type Caller, type ItemFields, itemLabel, makeChangeRunner, orDie, plural, quote, type Recorder, UndoPlan } from "./Changes.ts"
import { LibraryEvents } from "./Events.ts"
import { folderRootsOf, makeFolders } from "./Folders.ts"
import { makeLinks } from "./Links.ts"
import { makeHighlights, type NewHighlight } from "./Highlights.ts"
import { relatedItems } from "./Related.ts"
import { selectItems } from "./Rows.ts"
import { parseSearch } from "@aruvi/api/domain/SearchQuery"
import { matchingIds, type QueryVector, type SearchInput, searchIds, searchItems, toFtsQuery } from "./Search.ts"
import { reindexItems, unindexItems } from "./SearchIndex.ts"
import { cleanTags, makeTags } from "./Tags.ts"
import { normalizeUrl } from "@aruvi/api/urls"

export const TRASH_DAYS = 30
const MAX_BULK = 500

const decodeDetailRows = decodeRows(Schema.Struct({
  markdown: Schema.NullOr(Schema.String),
  archive_url: Schema.NullOr(Schema.String),
  snapshot_id: Schema.NullOr(Schema.String),
  snapshot_size: Schema.NullOr(Schema.Finite),
  snapshot_at: Schema.NullOr(Schema.Finite)
}))
const MAX_NOTE = 200_000
const MAX_TITLE = 500

export interface SaveLinkInput {
  readonly url: string
  /** The page as the browser has it, read instead of fetching it. */
  readonly html?: string | undefined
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
  /** Puts items in the read later queue, or takes them out once read. Archiving takes them out too. */
  readonly readLater?: boolean | undefined
  /** Pins items, or unpins them. An item keeps its pin when it's archived. */
  readonly pinned?: boolean | undefined
  /** When a reminder brings the items back to Read later, in ms, or `null` to clear it. */
  readonly remindAt?: number | null | undefined
}

export interface ItemPatch extends BulkPatch {
  readonly title?: string | undefined
  readonly note?: string | undefined
  /** A link's new address. The page is fetched again. */
  readonly url?: string | undefined
  /** A link's cover, as a web address; `null` goes back to the page's own image. */
  readonly coverUrl?: string | null | undefined
}

export class Library extends Context.Service<Library, {
  readonly saveLink: (caller: Caller, input: SaveLinkInput) => Effect.Effect<
    { item: Item; merged: boolean; change: ChangeResult },
    BadRequest | NotFound
  >
  /** The item already saved at this address, in any state, or `null`. */
  readonly findLink: (userId: string, url: string) => Effect.Effect<Item | null, BadRequest>
  readonly saveNote: (caller: Caller, input: SaveNoteInput) => Effect.Effect<{ item: Item; change: ChangeResult }, BadRequest | NotFound>
  readonly getItem: (userId: string, id: string) => Effect.Effect<ItemDetail, NotFound>
  readonly getItems: (userId: string, ids: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<Item>>
  readonly search: (userId: string, input: SearchInput) => Effect.Effect<ItemPage, NotFound>
  /** The ids of every item a search matches, in its order, up to `MAX_IDS`, to act on them all. */
  readonly searchIds: (userId: string, input: SearchInput) => Effect.Effect<ReadonlyArray<string>, NotFound>
  /** Which of these items a search matches by its words and filters, without meaning. */
  readonly matching: (userId: string, query: string, ids: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<string>, NotFound>
  /** Up to `limit` active items about the same thing as this one, closest first. */
  readonly related: (userId: string, id: string, limit?: number) => Effect.Effect<ReadonlyArray<Item>, NotFound>
  readonly updateItem: (caller: Caller, id: string, patch: ItemPatch) => Effect.Effect<{ item: Item; change: ChangeResult }, BadRequest | NotFound | Conflict>
  /** Fetches links again, to retry a failed fetch or pick up a page that changed. */
  readonly refetchItems: (caller: Caller, ids: ReadonlyArray<string>, from?: "page" | "wayback") => Effect.Effect<ChangeResult, BadRequest | NotFound>
  readonly updateItems: (caller: Caller, ids: ReadonlyArray<string>, patch: BulkPatch) => Effect.Effect<ChangeResult, BadRequest | NotFound>
  readonly trashItems: (caller: Caller, ids: ReadonlyArray<string>) => Effect.Effect<ChangeResult, BadRequest | NotFound>
  readonly restoreItems: (caller: Caller, ids: ReadonlyArray<string>) => Effect.Effect<ChangeResult, BadRequest | NotFound>
  readonly deleteForever: (caller: Caller, ids: ReadonlyArray<string>) => Effect.Effect<ChangeResult, BadRequest | NotFound>
  readonly emptyTrash: (caller: Caller) => Effect.Effect<ChangeResult>
  readonly purgeExpiredTrash: Effect.Effect<number>
  /** Brings items whose reminder is due back to Read later. Run by the worker; safe to run twice. */
  readonly resurfaceDue: Effect.Effect<number>
  /** A few old items at random, to keep or let go, and how many are left to go through. */
  readonly shuffle: (userId: string, limit?: number) => Effect.Effect<{ items: ReadonlyArray<Item>; left: number }>
  /** Marks items as kept in Shuffle, so they don't come up again for three months. */
  readonly keepItems: (userId: string, ids: ReadonlyArray<string>) => Effect.Effect<void, BadRequest | NotFound>
  readonly listFolders: (userId: string) => Effect.Effect<ReadonlyArray<Folder>>
  /** Any folder, smart ones too, by id or path. An empty path or `/` is the top level, `null`; `undefined` stays as it is. */
  readonly findFolder: (userId: string, ref: string | null | undefined) => Effect.Effect<Folder | null | undefined, NotFound>
  /**
   * Turns a folder id or a path such as `work/design` into the id of a folder
   * to put things in. Smart folders fill themselves, so they're refused.
   * An empty path or `/` is the top level, `null`; `undefined` stays as it is.
   */
  readonly resolveFolder: (userId: string, ref: string | null | undefined) => Effect.Effect<string | null | undefined, BadRequest | NotFound>
  /**
   * Makes a folder. A name such as `work/design` makes the missing parents too.
   * With a `query` it's a smart folder, which shows every item that search matches.
   */
  readonly createFolder: (caller: Caller, input: { name: string; parentId?: string | null | undefined; query?: string | undefined; itemIds?: ReadonlyArray<string> | undefined }) => Effect.Effect<{ folder: Folder; change: ChangeResult }, BadRequest | NotFound | Conflict>
  /** Renames or moves a folder, or changes a smart folder's search. */
  readonly updateFolder: (caller: Caller, id: string, input: { name?: string | undefined; parentId?: string | null | undefined; query?: string | undefined }) => Effect.Effect<{ folder: Folder; change: ChangeResult }, BadRequest | NotFound | Conflict>
  readonly deleteFolder: (caller: Caller, id: string) => Effect.Effect<ChangeResult, NotFound>
  readonly listTags: (userId: string) => Effect.Effect<ReadonlyArray<TagSummary>>
  readonly promoteTag: (caller: Caller, name: string) => Effect.Effect<ChangeResult, NotFound>
  readonly renameTag: (caller: Caller, from: string, to: string) => Effect.Effect<ChangeResult, BadRequest | NotFound>
  readonly deleteTag: (caller: Caller, name: string) => Effect.Effect<ChangeResult, NotFound>
  /** Tags that look alike, and tags on a single item. */
  readonly tagCleanup: (userId: string) => Effect.Effect<TagCleanup>
  /** Moves several tags onto one, as one change. */
  readonly mergeTags: (caller: Caller, from: ReadonlyArray<string>, into: string) => Effect.Effect<ChangeResult, BadRequest | NotFound>
  /** Takes several tags off every item, as one change. */
  readonly deleteTags: (caller: Caller, names: ReadonlyArray<string>) => Effect.Effect<ChangeResult, NotFound>
  /** Adds tags by AI to an item. Used by the enrichment job. */
  readonly addAiTags: (userId: string, itemId: string, tags: ReadonlyArray<string>) => Effect.Effect<void>
  readonly listActivity: (userId: string, input: { offset?: number | undefined; limit?: number | undefined }) => Effect.Effect<{ entries: ReadonlyArray<ActivityEntry>; nextOffset: number | null }>
  readonly undo: (caller: Caller, activityId: string) => Effect.Effect<ChangeResult, BadRequest | NotFound>
  readonly redo: (caller: Caller, activityId: string) => Effect.Effect<ChangeResult, BadRequest | NotFound>
  /**
   * Runs a change through the activity log with its undo plan, for services
   * built on the library such as file uploads.
   */
  readonly runChange: <A, E>(
    caller: Caller,
    action: string,
    body: (recorder: Recorder) => Effect.Effect<{ result: A; summary: string }, E, SqlClient.SqlClient>
  ) => Effect.Effect<{ result: A; change: ChangeResult }, Exclude<E, { readonly _tag: "SqlError" }>>
  /** Marks a passage in an item's text. */
  readonly addHighlight: (caller: Caller, itemId: string, input: NewHighlight) => Effect.Effect<{ highlight: Highlight; change: ChangeResult }, BadRequest | NotFound>
  /** Changes a highlight's note; an empty note clears it. */
  readonly updateHighlight: (caller: Caller, id: string, input: { note: string }) => Effect.Effect<{ highlight: Highlight; change: ChangeResult }, BadRequest | NotFound>
  readonly deleteHighlight: (caller: Caller, id: string) => Effect.Effect<ChangeResult, NotFound>
  /** Highlights across the library, or one item's, newest first. */
  readonly listHighlights: (userId: string, input: { itemId?: string | undefined; offset?: number | undefined; limit?: number | undefined; random?: boolean | undefined }) => Effect.Effect<HighlightPage, NotFound>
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

    // Recent query embeddings, so typing and paging don't ask AI again.
    const queryVectors = new Map<string, ReadonlyArray<number>>()
    /** The query's embedding when the library has embeddings, else nothing. Never fails. */
    const embedQuery = (userId: string, query: string): Effect.Effect<QueryVector | undefined> =>
      Effect.gen(function*() {
        const words = parseSearch(query).words
        if (toFtsQuery(words) === "") return undefined
        if ((yield* aiSettings.running)?.embeddings !== true) return undefined
        const text = words.join(" ").replace(/"/g, "")
        const cached = queryVectors.get(text)
        if (cached !== undefined) return { model: EMBEDDING_MODEL, vector: cached }
        const [vector] = yield* ai.embed([text], "search").pipe(Effect.timeout("4 seconds"))
        if (vector === undefined) return undefined
        if (queryVectors.size >= 500) queryVectors.delete(queryVectors.keys().next().value!)
        queryVectors.set(text, vector)
        return { model: EMBEDDING_MODEL, vector }
      }).pipe(
        Effect.catchCause((cause) => Effect.logDebug("Searching by keywords only", cause).pipe(Effect.as(undefined)))
      )

    const webhooks = queueWebhooks(sql, jobs)
    const rules = queueRules(sql, jobs)
    const runner = makeChangeRunner(sql, events, (userId, activityId, event, created) =>
      Effect.andThen(webhooks(userId, activityId, event), rules(userId, created, activityId)))
    const { change } = runner
    const { listFolders, folderRows, findFolder, resolveFolder, folderName, createFolder, updateFolder, deleteFolder } = makeFolders(sql, change)
    const tags = makeTags(sql, runner)
    const links = makeLinks(sql)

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

    const setTags = Effect.fnUntraced(function*(recorder: Recorder, itemId: string, addTags: ReadonlyArray<string>, removeTags: ReadonlyArray<string>) {
      for (const tag of addTags) yield* recorder.setTag(itemId, tag, "person")
      for (const tag of removeTags) yield* recorder.setTag(itemId, tag, null)
    })

    const loadOne = (userId: string, id: string) =>
      fullId("items", userId, id).pipe(
        Effect.flatMap((full) => orDie(selectItems(userId, [full]))),
        Effect.flatMap(([item]) => item === undefined ? Effect.fail(new NotFound({ message: "That item doesn't exist." })) : Effect.succeed(item))
      )

    /** Marks links as waiting and queues their fetch. The fetch replaces their text and the page's details. */
    const queueFetch = Effect.fnUntraced(function*(userId: string, ids: ReadonlyArray<string>, via: "wayback" | null = null) {
      if (ids.length === 0) return
      yield* orDie(sql`
        UPDATE item_content SET fetch_status = 'pending', fetch_error = NULL, fetch_via = ${via}
        WHERE user_id = ${userId} AND ${inList(sql, "item_id", ids)}
      `)
      for (const itemId of ids) yield* jobs.fetchLink({ userId, itemId })
      yield* events.publish(userId, { kind: "items", ids })
    })

    /** A reminder is for a real time in the next ten years. */
    const checkRemind = (patch: BulkPatch) =>
      patch.remindAt === undefined || patch.remindAt === null
        ? Effect.void
        : Clock.currentTimeMillis.pipe(Effect.flatMap((now) =>
          Number.isFinite(patch.remindAt) && patch.remindAt! > 0 && patch.remindAt! < now + 10 * 365 * 24 * 60 * 60 * 1000
            ? Effect.void
            : Effect.fail(new BadRequest({ message: "Pick a time in the next ten years for the reminder." }))
        ))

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
              source: itemSource(caller.actor)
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
      if (input.html !== undefined && input.html.trim() !== "") {
        // The browser's copy is read in place of a fetch, also for a page saved again.
        yield* orDie(sql`
          UPDATE item_content SET page_html = ${input.html}, fetch_status = 'pending', fetch_error = NULL, fetch_via = NULL
          WHERE user_id = ${caller.userId} AND item_id = ${result.id}
        `)
        yield* jobs.fetchLink({ userId: caller.userId, itemId: result.id })
      } else if (!result.merged) yield* jobs.fetchLink({ userId: caller.userId, itemId: result.id })
      const item = yield* loadOne(caller.userId, result.id)
      return { item, merged: result.merged, change: changeResult }
    })

    const findLink = Effect.fn("Library.findLink")(function*(userId: string, url: string) {
      const normalized = normalizeUrl(url)
      if (normalized === undefined) return yield* new BadRequest({ message: "That doesn't look like a web address." })
      const [row] = yield* orDie(sql<{ id: string }>`SELECT id FROM items WHERE user_id = ${userId} AND url_key = ${normalized.key}`)
      if (row === undefined) return null
      const [item] = yield* orDie(selectItems(userId, [row.id]))
      return item ?? null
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
            source: itemSource(caller.actor)
          })
          for (const tag of cleanTags(input.tags)) yield* recorder.setTag(id, tag, "person")
          return { result: id, summary: `Saved the note ${quote(title)}` }
        }))
      yield* queue(caller.userId, result, "note")
      return { item: yield* loadOne(caller.userId, result), change: changeResult }
    })

    const highlights = makeHighlights(sql, runner, (userId, id) => loadOne(userId, id).pipe(Effect.provideService(SqlClient.SqlClient, sql)))

    const getItem = Effect.fn("Library.getItem")(function*(userId: string, id: string) {
      const item = yield* loadOne(userId, id)
      const [content] = yield* orDie(sql`
        SELECT c.markdown, c.archive_url, s.id AS snapshot_id, s.size AS snapshot_size, s.created_at AS snapshot_at
        FROM items i LEFT JOIN item_content c ON c.item_id = i.id
        LEFT JOIN files s ON s.item_id = i.id AND s.kind = 'snapshot'
        WHERE i.id = ${item.id} AND i.user_id = ${userId}
      `).pipe(Effect.flatMap(decodeDetailRows))
      const folderPath = item.folderId === null ? undefined : folderPaths(yield* folderRows(userId)).get(item.folderId)
      return {
        ...item,
        highlights: yield* highlights.forItem(userId, item.id),
        folderPath: folderPath?.join("/") ?? null,
        content: content?.markdown ?? null,
        snapshot: content === undefined || content.snapshot_id === null
          ? null
          : { fileId: content.snapshot_id, size: content.snapshot_size ?? 0, savedAt: content.snapshot_at ?? 0 },
        archiveUrl: content?.archive_url ?? null,
        links: yield* links.outgoing(userId, item.id, item.note),
        backlinks: yield* links.incoming(userId, item)
      } satisfies ItemDetail
    })

    const updateItem = Effect.fn("Library.updateItem")(function*(caller: Caller, shortOrFullId: string, patch: ItemPatch) {
      const item = yield* loadOne(caller.userId, shortOrFullId)
      const id = item.id
      yield* checkText(patch)
      yield* checkRemind(patch)
      if ((patch.url !== undefined || patch.coverUrl !== undefined) && item.type !== "link") {
        return yield* new BadRequest({ message: "Only links have an address and a cover." })
      }
      const address = patch.url === undefined ? undefined : normalizeUrl(patch.url)
      if (patch.url !== undefined && address === undefined) return yield* new BadRequest({ message: "That doesn't look like a web address." })
      if (address !== undefined) {
        const [other] = yield* orDie(sql<{ id: string; title: string; url: string | null }>`
          SELECT id, title, url FROM items WHERE user_id = ${caller.userId} AND url_key = ${address.key} AND id != ${id}
        `)
        if (other !== undefined) return yield* new Conflict({ message: `That address is already saved as ${itemLabel(other)}.` })
      }
      const coverUrl = patch.coverUrl?.trim()
      if (coverUrl !== undefined && normalizeUrl(coverUrl) === undefined) {
        return yield* new BadRequest({ message: "A cover needs the web address of an image." })
      }
      const moved = address !== undefined && address.url !== item.url ? address : undefined
      if (patch.readLater === true && !("read_later_at" in readLaterFields(item, patch, 0))) {
        return yield* new BadRequest({ message: "Only items in your library can go in Read later. Unarchive or restore it first." })
      }
      const folderId = yield* resolveFolder(caller.userId, patch.folderId)
      const { change: changeResult } = yield* change(caller, "update", (recorder) =>
        Effect.gen(function*() {
          const fields: { -readonly [K in keyof ItemFields]: ItemFields[K] } = {}
          if (patch.title !== undefined) fields.title = patch.title.trim()
          if (patch.note !== undefined) fields.note = patch.note
          // A new address clears what came from the old page; the fetch fills it in again.
          if (moved !== undefined) Object.assign(fields, { url: moved.url, url_key: moved.key, preview_image_url: null, favicon_url: null, site_name: null })
          if (patch.coverUrl !== undefined) fields.cover_url = coverUrl ?? null
          if (folderId !== undefined) fields.folder_id = folderId
          if (patch.archived !== undefined && item.state !== "trashed") fields.state = patch.archived ? "archived" : "active"
          Object.assign(fields, readLaterFields(item, patch, recorder.now), pinFields(item, patch, recorder.now), remindFields(patch))
          yield* recorder.updateItem(id, fields)
          yield* setTags(recorder, id, cleanTags(patch.addTags), cleanTags(patch.removeTags))
          return { result: undefined, summary: describeUpdate(item, patch) }
        }))
      if (moved !== undefined) yield* queueFetch(caller.userId, [id])
      if (patch.note !== undefined && item.type === "note") yield* queue(caller.userId, id, item.type)
      else if (patch.note !== undefined || patch.title !== undefined) yield* queue(caller.userId, id, item.type, ["embed"])
      return { item: yield* loadOne(caller.userId, id), change: changeResult }
    })

    const updateItems = Effect.fn("Library.updateItems")(function*(caller: Caller, ids: ReadonlyArray<string>, patch: BulkPatch) {
      yield* checkRemind(patch)
      const items = yield* requireItems(caller.userId, ids)
      if (patch.readLater === true && items.every((item) => !("read_later_at" in readLaterFields(item, patch, 0)))) {
        return yield* new BadRequest({ message: "Only items in your library can go in Read later. Unarchive or restore them first." })
      }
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
            Object.assign(fields, readLaterFields(item, patch, recorder.now), pinFields(item, patch, recorder.now), remindFields(patch))
            yield* recorder.updateItem(item.id, fields)
            yield* setTags(recorder, item.id, addTags, removeTags)
          }
          const what = items.length === 1 ? itemLabel(items[0]!) : plural(items.length, "item")
          const parts = [
            folderId !== undefined ? `Moved ${what} to ${target}` : undefined,
            addTags.length > 0 ? `Tagged ${what} ${addTags.join(", ")}` : undefined,
            removeTags.length > 0 ? `Removed ${removeTags.join(", ")} from ${what}` : undefined,
            patch.archived === true ? `Archived ${what}` : patch.archived === false ? `Unarchived ${what}` : undefined,
            patch.readLater === true ? `Added ${what} to Read later` : patch.readLater === false ? `Marked ${what} as read` : undefined,
            patch.pinned === true ? `Pinned ${what}` : patch.pinned === false ? `Unpinned ${what}` : undefined,
            patch.remindAt === null ? `Cleared the reminder on ${what}` : patch.remindAt !== undefined ? `Set a reminder for ${what}` : undefined
          ].filter((part) => part !== undefined)
          return { result: undefined, summary: parts.join(". ") || `Changed ${what}` }
        }))
      return result
    })

    const refetchItems = Effect.fn("Library.refetchItems")(function*(caller: Caller, ids: ReadonlyArray<string>, from: "page" | "wayback" = "page") {
      const links = (yield* requireItems(caller.userId, ids)).filter((item) => item.type === "link" && item.url !== null)
      if (links.length === 0) return yield* new BadRequest({ message: "Only links can be fetched again." })
      const linkIds = links.map((item) => item.id)
      // The page's old text can't be brought back, so this is logged but not undoable.
      const { change: result } = yield* change(caller, "refetch", () =>
        Effect.succeed({
          result: undefined,
          summary: from === "wayback"
            ? `Reading ${links.length === 1 ? itemLabel(links[0]!) : plural(links.length, "link")} from the Wayback Machine`
            : `Fetching ${links.length === 1 ? itemLabel(links[0]!) : plural(links.length, "link")} again`,
          itemIds: linkIds
        }), { undoable: false })
      yield* queueFetch(caller.userId, linkIds, from === "wayback" ? "wayback" : null)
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

    /** Works through ids a batch at a time, each in its own transaction, so a run cut short keeps what it did. */
    const inBatches = <E, R>(ids: ReadonlyArray<string>, run: (ids: ReadonlyArray<string>) => Effect.Effect<unknown, E, R>) =>
      Effect.forEach(Array.from({ length: Math.ceil(ids.length / MAX_BULK) }, (_, n) => ids.slice(n * MAX_BULK, (n + 1) * MAX_BULK)), run, { discard: true })

    /** Deletes items and their content for good. Files are removed by the purge job. */
    const deleteRows = (userId: string, ids: ReadonlyArray<string>) =>
      Effect.gen(function*() {
        if (ids.length === 0) return
        yield* unindexItems(ids)
        yield* sql`DELETE FROM items WHERE user_id = ${userId} AND ${inList(sql, "id", ids)}`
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
      yield* inBatches(rows.map((row) => row.id), (ids) =>
        change(caller, "delete", () =>
          deleteRows(caller.userId, ids).pipe(
            Effect.as({ result: undefined, summary: `Emptied the trash (${plural(ids.length, "item")})`, itemIds: ids })
          ), { undoable: false }).pipe(Effect.andThen(events.publish(caller.userId, { kind: "items", ids }))))
      return { activityId: null, summary: `Emptied the trash (${plural(rows.length, "item")})` }
    })

    const purgeExpiredTrash = Effect.gen(function*() {
      const cutoff = (yield* Clock.currentTimeMillis) - TRASH_DAYS * 24 * 60 * 60 * 1000
      const rows = yield* orDie(sql<{ id: string; user_id: string }>`
        SELECT id, user_id FROM items WHERE state = 'trashed' AND trashed_at < ${cutoff}
      `)
      const byUser = Map.groupBy(rows, (row) => row.user_id)
      for (const [userId, items] of byUser) {
        yield* inBatches(items.map((row) => row.id), (ids) =>
          change({ userId, actor: { _tag: "Person", source: "web" } }, "purge", () =>
            deleteRows(userId, ids).pipe(
              Effect.as({ result: undefined, summary: `Removed ${plural(ids.length, "item")} after ${TRASH_DAYS} days in the trash`, itemIds: ids })
            ), { undoable: false }).pipe(
              Effect.andThen(sql`UPDATE activity SET actor_kind = 'system' WHERE user_id = ${userId} AND action = 'purge' AND actor_kind = 'person'`),
              orDie,
              Effect.andThen(events.publish(userId, { kind: "items", ids }))
            ))
      }
      return rows.length
    })

    /**
     * Brings items whose reminder is due back to the top of Read later, out of
     * the archive if need be, as one change per person that can be undone.
     * Items in the trash keep their reminder until they're restored.
     */
    const resurfaceDue = Effect.gen(function*() {
      const now = yield* Clock.currentTimeMillis
      const rows = yield* orDie(sql<{ id: string; user_id: string }>`
        SELECT id, user_id FROM items WHERE remind_at IS NOT NULL AND remind_at <= ${now} AND state != 'trashed' LIMIT 1000
      `)
      for (const [userId, due] of Map.groupBy(rows, (row) => row.user_id)) {
        const items = yield* orDie(selectItems(userId, due.map((row) => row.id)))
        if (items.length === 0) continue
        yield* change({ userId, actor: { _tag: "System", name: "Reminder", source: "reminders" } }, "remind", (recorder) =>
          Effect.gen(function*() {
            for (const item of items) {
              yield* recorder.updateItem(item.id, { remind_at: null, state: "active", read_later_at: recorder.now })
            }
            const what = items.length === 1 ? itemLabel(items[0]!) : plural(items.length, "item")
            return { result: undefined, summary: `Brought ${what} back to Read later` }
          }))
      }
      return rows.length
    })

    /**
     * A few old items picked at random, to keep or let go: active, saved more
     * than two weeks ago, not pinned or waiting in Read later, and not kept in
     * the last three months.
     */
    const shuffle = Effect.fn("Library.shuffle")(function*(userId: string, limit = 1) {
      const now = yield* Clock.currentTimeMillis
      const day = 24 * 60 * 60 * 1000
      const rows = yield* orDie(sql<{ id: string }>`
        SELECT id FROM items
        WHERE user_id = ${userId} AND state = 'active' AND pinned_at IS NULL AND read_later_at IS NULL AND remind_at IS NULL
          AND saved_at < ${now - 14 * day} AND (reviewed_at IS NULL OR reviewed_at < ${now - 90 * day})
        ORDER BY random() LIMIT ${Math.min(Math.max(Math.round(limit), 1), 20)}
      `)
      const [left] = yield* orDie(sql<{ n: number }>`
        SELECT COUNT(*) AS n FROM items
        WHERE user_id = ${userId} AND state = 'active' AND pinned_at IS NULL AND read_later_at IS NULL AND remind_at IS NULL
          AND saved_at < ${now - 14 * day} AND (reviewed_at IS NULL OR reviewed_at < ${now - 90 * day})
      `)
      return { items: yield* orDie(selectItems(userId, rows.map((row) => row.id))), left: left?.n ?? 0 }
    })

    /** Marks items as kept in Shuffle, so they rest for three months. Not a change to the library, so it isn't logged. */
    const keepItems = Effect.fn("Library.keepItems")(function*(userId: string, ids: ReadonlyArray<string>) {
      const items = yield* requireItems(userId, ids)
      const now = yield* Clock.currentTimeMillis
      yield* orDie(sql`UPDATE items SET reviewed_at = ${now} WHERE user_id = ${userId} AND ${inList(sql, "id", items.map((item) => item.id))}`)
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
          canRedo: row.undo !== null && row.undone_at !== null,
          undoneAt: row.undone_at,
          createdAt: row.created_at
        })),
        nextOffset: rows.length > limit ? offset + limit : null
      }
    })

    /** Undo and redo flip one activity entry back and forth; neither adds an entry of its own. */
    const flipChange = (undone: boolean) =>
      Effect.fn(undone ? "Library.undo" : "Library.redo")(function*(caller: Caller, shortOrFullId: string) {
        const activityId = yield* fullId("activity", caller.userId, shortOrFullId)
        const [row] = yield* orDie(sql<{ summary: string; undo: string | null; undone_at: number | null }>`
          SELECT summary, undo, undone_at FROM activity WHERE id = ${activityId} AND user_id = ${caller.userId}
        `)
        if (row === undefined) return yield* new NotFound({ message: "That change isn't in your activity log." })
        if (row.undo === null) return yield* new BadRequest({ message: "That change can't be undone." })
        if (undone && row.undone_at !== null) return yield* new BadRequest({ message: "That change was already undone." })
        if (!undone && row.undone_at === null) return yield* new BadRequest({ message: "That change isn't undone." })
        const plan = yield* Schema.decodeEffect(Schema.fromJsonString(UndoPlan))(row.undo).pipe(Effect.orDie)
        yield* runner.flip(caller.userId, activityId, plan, undone)
        // An address that changed back needs its page again.
        yield* queueFetch(caller.userId, plan.items.filter((entry) => "url_key" in entry.fields).map((entry) => entry.id))
        return { activityId: null, summary: `${undone ? "Undid" : "Redid"}: ${row.summary}` }
      })
    const undo = flipChange(true)
    const redo = flipChange(false)

    /**
     * A search as `searchItems` runs it: a smart folder runs its own search,
     * and any words or filters given narrow it.
     */
    const prepareSearch = Effect.fnUntraced(function*(userId: string, input: SearchInput) {
      const folder = yield* findFolder(userId, input.folderId)
      const smart = folder?.query ?? undefined
      const both = smart === undefined ? input.query : `${smart} ${input.query}`.trim()
      const folderId = smart === undefined ? folder === undefined ? undefined : folder?.id ?? null : undefined
      // Each `folder:` filter, the smart folder's or the query's, has to hold. Each is read on its own,
      // so a stray quote in one can't swallow the other's filters.
      const sets = [...(smart === undefined ? [] : [parseSearch(smart)]), parseSearch(input.query)]
      const wanted = sets.flatMap((set) => set.folders)
      const unwanted = sets.flatMap((set) => set.not.folders)
      const roots = wanted.length + unwanted.length === 0 ? {} : folderRootsOf(yield* folderRows(userId), wanted, unwanted)
      // Matches by meaning can't promise a smart folder's words, so its words keep the search to keywords.
      const semantic = smart !== undefined && parseSearch(smart).words.length > 0 ? undefined : yield* embedQuery(userId, both)
      return { input: { ...input, scope: smart, folderId, ...roots }, semantic }
    })

    /** How many items each person's latest search matched, so its next pages needn't count again. */
    const totals = new Map<string, { readonly key: string; readonly version: number; readonly total: number }>()

    const search = Effect.fn("Library.search")(function*(userId: string, input: SearchInput) {
      const prepared = yield* prepareSearch(userId, input)
      const { offset, limit: _, ...asked } = prepared.input
      const key = JSON.stringify(asked)
      const version = events.version(userId)
      const last = totals.get(userId)
      const known = (offset ?? 0) > 0 && last?.key === key && last.version === version ? last.total : undefined
      const page = yield* searchItems(userId, prepared.input, prepared.semantic, known).pipe(Effect.orDie)
      totals.set(userId, { key, version, total: page.total })
      return page
    })

    const searchAllIds = Effect.fn("Library.searchIds")(function*(userId: string, input: SearchInput) {
      const prepared = yield* prepareSearch(userId, input)
      return yield* searchIds(userId, prepared.input, MAX_IDS, prepared.semantic).pipe(Effect.orDie)
    })

    const matching = Effect.fn("Library.matching")(function*(userId: string, query: string, ids: ReadonlyArray<string>) {
      const sets = [parseSearch(query)]
      const wanted = sets.flatMap((set) => set.folders)
      const unwanted = sets.flatMap((set) => set.not.folders)
      const roots = wanted.length + unwanted.length === 0 ? {} : folderRootsOf(yield* folderRows(userId), wanted, unwanted)
      return yield* matchingIds(userId, { query, ...roots }, ids).pipe(Effect.orDie)
    })

    const related = Effect.fn("Library.related")(function*(userId: string, id: string, limit = 5) {
      const item = yield* loadOne(userId, id)
      return yield* orDie(relatedItems(userId, item.id, Math.min(Math.max(limit, 1), 20)))
    })

    const itemsChanged = (userId: string, ids: ReadonlyArray<string>) =>
      reindexItems(ids).pipe(Effect.andThen(events.publish(userId, { kind: "items", ids })), orDie)

    // Helpers read the SQL client from context, so provide the one captured here.
    const p = <Args extends ReadonlyArray<any>, A, E>(
      f: (...args: Args) => Effect.Effect<A, E, SqlClient.SqlClient>
    ) => (...args: Args) => Effect.provideService(f(...args), SqlClient.SqlClient, sql)

    return Library.of({
      saveLink: p(saveLink),
      findLink: p(findLink),
      saveNote: p(saveNote),
      getItem: p(getItem),
      getItems: p((userId: string, ids: ReadonlyArray<string>) => orDie(selectItems(userId, ids))),
      search: p(search),
      searchIds: p(searchAllIds),
      matching: p(matching),
      related: p(related),
      updateItem: p(updateItem),
      updateItems: p(updateItems),
      refetchItems: p(refetchItems),
      trashItems: p(setState("trash", (what) => `Moved ${what} to the trash`, "trashed")),
      restoreItems: p(setState("restore", (what) => `Restored ${what}`, "active")),
      deleteForever: p(deleteForever),
      emptyTrash: p(emptyTrash),
      purgeExpiredTrash: Effect.provideService(purgeExpiredTrash, SqlClient.SqlClient, sql),
      resurfaceDue: Effect.provideService(resurfaceDue, SqlClient.SqlClient, sql),
      shuffle: p(shuffle),
      keepItems: p(keepItems),
      listFolders: p(listFolders),
      findFolder: p(findFolder),
      resolveFolder: p(resolveFolder),
      createFolder: p(createFolder),
      updateFolder: p(updateFolder),
      deleteFolder: p(deleteFolder),
      listTags: p(tags.listTags),
      promoteTag: p(tags.promoteTag),
      renameTag: p(tags.renameTag),
      deleteTag: p(tags.deleteTag),
      tagCleanup: p(tags.tagCleanup),
      mergeTags: p(tags.mergeTags),
      deleteTags: p(tags.deleteTags),
      addAiTags: p(tags.addAiTags),
      listActivity: p(listActivity),
      undo: p(undo),
      redo: p(redo),
      itemsChanged: p(itemsChanged),
      addHighlight: p(highlights.add),
      updateHighlight: p(highlights.update),
      deleteHighlight: p(highlights.remove),
      listHighlights: p(highlights.list),
      runChange: (caller, action, body) => Effect.provideService(change(caller, action, body), SqlClient.SqlClient, sql)
    })
  }))
}

const firstLine = (text: string) => {
  const line = text.trim().split("\n")[0]?.replace(/^#+\s*/, "").trim() ?? ""
  return line.length > 80 ? `${line.slice(0, 77)}…` : line || "Untitled note"
}

/**
 * The queue fields a patch sets. Only active items join the queue, or archived
 * ones the same patch brings back. An item keeps its place when it's added
 * again, and leaves the queue when it's archived.
 */
const readLaterFields = (item: Item, patch: BulkPatch, now: number): ItemFields => {
  const active = item.state === "active" ? patch.archived !== true : item.state === "archived" && patch.archived === false
  if (patch.readLater === true && active) return { read_later_at: item.readLaterAt ?? now }
  if (patch.readLater === false || patch.archived === true) return { read_later_at: null }
  return {}
}

/** The pin fields a patch sets. Pinning again keeps the first pin's time. */
const pinFields = (item: Item, patch: BulkPatch, now: number): ItemFields =>
  patch.pinned === true ? { pinned_at: item.pinnedAt ?? now } : patch.pinned === false ? { pinned_at: null } : {}

/** The reminder fields a patch sets. */
const remindFields = (patch: BulkPatch): ItemFields =>
  patch.remindAt === undefined ? {} : { remind_at: patch.remindAt === null ? null : Math.round(patch.remindAt) }

const describeUpdate = (item: Item, patch: ItemPatch) => {
  const label = itemLabel(item)
  const changed = Object.entries(patch).filter(([, value]) => value !== undefined).map(([key]) => key)
  const only = (...keys: Array<string>) => changed.length > 0 && changed.every((key) => keys.includes(key))
  if (patch.archived === true) return `Archived ${label}`
  if (patch.archived === false) return `Unarchived ${label}`
  if (only("readLater")) return patch.readLater ? `Added ${label} to Read later` : `Marked ${label} as read`
  if (only("pinned")) return patch.pinned ? `Pinned ${label}` : `Unpinned ${label}`
  if (only("remindAt")) return patch.remindAt === null ? `Cleared the reminder on ${label}` : `Set a reminder for ${label}`
  if (only("folderId")) return `Moved ${label}`
  if (only("addTags", "removeTags")) return `Changed the tags on ${label}`
  if (only("note")) return `Edited the note on ${label}`
  if (only("url")) return `Changed the address of ${label}`
  if (only("coverUrl")) return patch.coverUrl === null ? `Removed the cover of ${label}` : `Changed the cover of ${label}`
  if (patch.title !== undefined && only("title")) return `Renamed ${label} to ${quote(patch.title.trim())}`
  return `Edited ${label}`
}
