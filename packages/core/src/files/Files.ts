import { itemSource } from "@aruvi/api/domain/User"
import { Clock, Context, Effect, Layer, Schema, Sink, Stream } from "effect"
import { SqlClient } from "effect/sql"
import { BadRequest, NotFound } from "@aruvi/api/Errors"
import { decodeRows, inList, newId } from "../Database.ts"
import type { ChangeResult, Item } from "@aruvi/api/domain/Item"
import { Jobs } from "../jobs/Jobs.ts"
import { type Caller, itemLabel } from "../library/Changes.ts"
import { Library } from "../library/Library.ts"
import { cleanTag } from "../library/Tags.ts"
import { LibraryTerms } from "../Terms.ts"
import { selectItems } from "../library/Rows.ts"
import { fileUrl } from "@aruvi/api/urls"
import { FileStorage, type StorageError } from "./FileStorage.ts"
import { MAX_FILE_SIZE } from "@aruvi/api/Limits"
import { extensionFor, type FileKind, sniffFile, titleFromName } from "./FileTypes.ts"

/** An image or PDF that's in storage, but that nothing in the library points to yet. */
export interface NewFile {
  readonly id: string
  readonly key: string
  readonly kind: FileKind
  readonly size: number
}

export interface SaveFileInput {
  readonly file: NewFile
  readonly name: string
  readonly title?: string | undefined
  readonly note?: string | undefined
  readonly tags?: ReadonlyArray<string> | undefined
  readonly folderId?: string | null | undefined
}

export interface StoredFile {
  /** Where it is in storage. */
  readonly key: string
  readonly mimeType: string
  readonly name: string | null
  readonly size: number
}

const DAY = 86_400_000
const tooLarge = new BadRequest({ message: "Files can be at most 50 MB." })
const unsupported = new BadRequest({ message: "Aruvi saves images and PDFs. That file is neither." })
const full = new BadRequest({ message: "Your room for files is used up, though links and notes still save. To make room, delete some items and empty the trash." })
const notImage = new BadRequest({ message: "A cover has to be an image." })

/** Enough of a file to tell what it is. */
export const firstBytes = Sink.fold(
  () => new Uint8Array(),
  (read) => read.byteLength < 1024,
  (read, chunk: Uint8Array) => Effect.succeed<Uint8Array<ArrayBuffer>>(Buffer.concat([read, chunk]))
)

const decodeFileRows = decodeRows(Schema.Struct({
  storage_key: Schema.String,
  mime_type: Schema.String,
  name: Schema.NullOr(Schema.String),
  size: Schema.Finite
}))
const decodeOrphanRows = decodeRows(Schema.Struct({ id: Schema.String, storage_key: Schema.String }))

/** Images and PDFs: uploads, links that turn out to be files, snapshots of pages, and serving them back. */
export class Files extends Context.Service<Files, {
  /**
   * Puts an image or PDF in storage as it comes in. Give it to one of the
   * next three, which remove it again if they fail.
   */
  readonly add: <E>(userId: string, stream: Stream.Stream<Uint8Array, E>) => Effect.Effect<NewFile, BadRequest | StorageError | E>
  /** What the files take, and the room the admin gives each person for them, if there's a limit. */
  readonly room: Effect.Effect<{ readonly used: number; readonly limit: number | null }>
  /** Removes a file that nothing came to point to. */
  readonly discard: (file: NewFile) => Effect.Effect<void>
  readonly save: (caller: Caller, input: SaveFileInput) => Effect.Effect<{ item: Item; change: ChangeResult }, BadRequest | NotFound>
  /** Uploads an image as a link's cover. The link keeps the file, so undo can switch back to it. */
  readonly setCover: (caller: Caller, itemId: string, file: NewFile, name: string) => Effect.Effect<{ item: Item; change: ChangeResult }, BadRequest | NotFound>
  /** Turns a saved link into an image or PDF item when its URL serves one. */
  readonly attachToLink: (userId: string, itemId: string, file: NewFile, url: string) => Effect.Effect<void, BadRequest>
  /**
   * Keeps a snapshot of a link's page, replacing any earlier one. The old
   * file goes with the next purge. False when the item is gone or not a link,
   * or there's no room left.
   */
  readonly saveSnapshot: (userId: string, itemId: string, html: Uint8Array) => Effect.Effect<boolean>
  readonly find: (userId: string, fileId: string) => Effect.Effect<StoredFile, NotFound>
  /** An item's file for text extraction and AI, with its bytes still to be read. */
  readonly ofItem: (userId: string, itemId: string) => Effect.Effect<{ readonly mimeType: string; readonly size: number; readonly bytes: Effect.Effect<Uint8Array> } | undefined>
  /** Removes stored files whose items were deleted. */
  readonly purgeOrphans: Effect.Effect<number>
  /**
   * Removes files in the person's folder that nothing in the library knows, such as
   * an upload cut short between storage and the database. Only old ones, so
   * one that's just coming in is safe.
   */
  readonly sweepStrays: (userId: string) => Effect.Effect<number, StorageError>
}>()("aruvi/Files") {
  static readonly layer = Layer.effect(
    Files,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const storage = yield* FileStorage
      const library = yield* Library
      const jobs = yield* Jobs
      const orDie = Effect.orDie

      const terms = yield* LibraryTerms
      const room = sql<{ bytes: number }>`SELECT bytes FROM files_size`.pipe(
        Effect.map(([size]) => ({ used: size!.bytes, limit: terms.current().filesLimit })),
        orDie
      )
      /** For the end of a change that adds a file, which it undoes when that's one too many. Files can come in side by side. */
      const checkRoom = Effect.flatMap(room, ({ limit, used }) => limit !== null && used > limit ? Effect.fail(full) : Effect.void)

      const add = <E>(userId: string, stream: Stream.Stream<Uint8Array, E>) =>
        Effect.gen(function*() {
          const [start, rest] = yield* Stream.peel(stream, firstBytes)
          const kind = sniffFile(start)
          if (kind === undefined) return yield* unsupported
          const { limit, used } = yield* room
          const left = limit === null ? Number.POSITIVE_INFINITY : limit - used
          const id = newId()
          const key = `${userId}/${id}.${extensionFor(kind.mimeType)}`
          let size = 0
          const counted = Stream.concat(Stream.succeed(start), rest).pipe(
            Stream.tap((chunk) => {
              size += chunk.byteLength
              return size > MAX_FILE_SIZE ? Effect.fail(tooLarge) : size > left ? Effect.fail(full) : Effect.void
            })
          )
          yield* storage.write(key, counted, kind.mimeType)
          return { id, key, kind, size }
        }).pipe(Effect.scoped)
      const discard = (file: NewFile) => storage.remove(file.key)

      const save = Effect.fn("Files.save")(function*(caller: Caller, input: SaveFileInput) {
        const folderId = (yield* library.resolveFolder(caller.userId, input.folderId)) ?? null
        const stored = input.file
        const title = input.title?.trim() || titleFromName(input.name) || (stored.kind.kind === "pdf" ? "PDF" : "Image")
        const result = yield* library.runChange(caller, "save", (recorder) =>
          Effect.gen(function*() {
            const id = newId()
            yield* recorder.insertItem({
              id,
              type: stored.kind.kind,
              url: null,
              urlKey: null,
              title,
              note: input.note ?? "",
              folderId,
              source: itemSource(caller.actor)
            })
            yield* sql`INSERT INTO files ${
              sql.insert({
                id: stored.id,
                user_id: caller.userId,
                item_id: id,
                storage_key: stored.key,
                mime_type: stored.kind.mimeType,
                size: stored.size,
                name: input.name.slice(0, 300),
                created_at: recorder.now
              })
            }`
            yield* checkRoom
            yield* sql`UPDATE item_content SET fetch_status = 'pending' WHERE item_id = ${id}`
            for (const tag of input.tags ?? []) {
              const clean = cleanTag(tag)
              if (clean !== "") yield* recorder.setTag(id, clean, "person")
            }
            return { result: id, summary: `Saved ${stored.kind.kind === "pdf" ? "the PDF" : "the image"} “${title}”` }
          })
        )
        yield* jobs.extractFile({ userId: caller.userId, itemId: result.result })
        const [item] = yield* orDie(selectItems(caller.userId, [result.result]).pipe(Effect.provideService(SqlClient.SqlClient, sql)))
        return { item: item!, change: result.change }
      }, (effect, _, input) => Effect.onError(effect, () => discard(input.file)))

      const setCover = Effect.fn("Files.setCover")(function*(caller: Caller, shortOrFullId: string, stored: NewFile, name: string) {
        const item = yield* library.getItem(caller.userId, shortOrFullId)
        if (item.type !== "link") return yield* new BadRequest({ message: "Only links have a cover." })
        if (stored.kind.kind !== "image") return yield* notImage
        const { change } = yield* library.runChange(caller, "update", (recorder) =>
          Effect.gen(function*() {
            yield* sql`INSERT INTO files ${
              sql.insert({
                id: stored.id,
                user_id: caller.userId,
                cover_of: item.id,
                storage_key: stored.key,
                mime_type: stored.kind.mimeType,
                size: stored.size,
                name: name.slice(0, 300),
                created_at: recorder.now
              })
            }`
            yield* checkRoom
            yield* recorder.updateItem(item.id, { cover_url: fileUrl(stored.id) })
            return { result: undefined, summary: `Changed the cover of ${itemLabel(item)}` }
          })
        )
        const [saved] = yield* orDie(selectItems(caller.userId, [item.id]).pipe(Effect.provideService(SqlClient.SqlClient, sql)))
        return { item: saved!, change }
      }, (effect, _caller, _id, file) => Effect.onError(effect, () => discard(file)))

      const attachToLink = Effect.fn("Files.attachToLink")(function*(userId: string, itemId: string, { id, key, kind, size }: NewFile, url: string) {
        const name = new URL(url).pathname.split("/").pop() || null
        const now = yield* Clock.currentTimeMillis
        const kept = yield* Effect.gen(function*() {
          yield* sql`
            UPDATE items SET type = ${kind.kind},
              title = CASE WHEN title = '' THEN ${titleFromName(name ?? "") || url} ELSE title END,
              updated_at = ${now}
            WHERE id = ${itemId} AND user_id = ${userId}
          `
          // Only links are checked for being broken.
          yield* sql`UPDATE item_content SET link_checked_at = NULL WHERE item_id = ${itemId}`
          const rows = yield* sql`INSERT INTO files ${
            sql.insert({
              id,
              user_id: userId,
              item_id: itemId,
              storage_key: key,
              mime_type: kind.mimeType,
              size,
              name,
              created_at: now
            })
          } ON CONFLICT DO NOTHING RETURNING id`
          yield* checkRoom
          return rows
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die))
        // The link had its file already, from an earlier try.
        if (kept.length === 0) yield* discard({ id, key, kind, size })
        yield* jobs.extractFile({ userId, itemId })
      }, (effect, _userId, _itemId, file) => Effect.onError(effect, () => discard(file)))

      const saveSnapshot = Effect.fn("Files.saveSnapshot")(function*(userId: string, itemId: string, html: Uint8Array) {
        const fileId = newId()
        const key = `${userId}/${fileId}.html.gz`
        const storedSize = yield* storage.put(key, html, "text/html").pipe(orDie)
        const now = yield* Clock.currentTimeMillis
        const saved = yield* Effect.gen(function*() {
          const [item] = yield* sql<{ title: string }>`
            SELECT title FROM items WHERE id = ${itemId} AND user_id = ${userId} AND type = 'link'
          `
          if (item === undefined) return false
          yield* sql`UPDATE files SET item_id = NULL WHERE item_id = ${itemId} AND user_id = ${userId} AND kind = 'snapshot'`
          yield* sql`INSERT INTO files ${
            sql.insert({
              id: fileId,
              user_id: userId,
              item_id: itemId,
              kind: "snapshot",
              storage_key: key,
              mime_type: "text/html",
              size: html.byteLength,
              stored_size: storedSize,
              name: `${titleFromName(item.title).slice(0, 80) || "page"}.html`,
              created_at: now
            })
          }`
          yield* checkRoom
          return true
        }).pipe(sql.withTransaction, Effect.catchTag("BadRequest", () => Effect.succeed(false)), orDie)
        if (!saved) yield* storage.remove(key)
        return saved
      })

      const fileRow = (userId: string, where: { fileId?: string; itemId?: string }) =>
        sql`
          SELECT f.storage_key, f.mime_type, f.name, f.size FROM files f
          WHERE f.user_id = ${userId} AND ${where.fileId !== undefined ? sql`f.id = ${where.fileId}` : sql`f.item_id = ${where.itemId!} AND f.kind = 'original'`}
        `.pipe(orDie, Effect.flatMap(decodeFileRows), Effect.map((rows) => rows[0]))

      const find = Effect.fn("Files.find")(function*(userId: string, fileId: string) {
        const row = yield* fileRow(userId, { fileId })
        if (row === undefined) return yield* new NotFound({ message: "That file isn't in your library." })
        return { key: row.storage_key, mimeType: row.mime_type, name: row.name, size: row.size }
      })

      const ofItem = Effect.fn("Files.ofItem")(function*(userId: string, itemId: string) {
        const row = yield* fileRow(userId, { itemId })
        if (row === undefined) return undefined
        const read = Effect.fnUntraced(function*(stream: Stream.Stream<Uint8Array, StorageError>) {
          // Filled as it comes in, because joining the pieces at the end would take twice the memory.
          const bytes = new Uint8Array(row.size)
          let offset = 0
          yield* Stream.runForEach(stream, (chunk) => Effect.sync(() => {
            bytes.set(chunk, offset)
            offset += chunk.byteLength
          }))
          return bytes
        })
        return {
          mimeType: row.mime_type,
          size: row.size,
          // By now the item says the file is there, so not finding it is a fault.
          bytes: storage.get(row.storage_key).pipe(Effect.flatMap(read), orDie)
        }
      })

      const purgeOrphans = Effect.gen(function*() {
        const rows = yield* orDie(sql`
          SELECT id, storage_key FROM files WHERE item_id IS NULL AND cover_of IS NULL LIMIT 500
        `).pipe(Effect.flatMap(decodeOrphanRows))
        if (rows.length === 0) return 0
        const removed = yield* storage.removeAll(rows.map((row) => row.storage_key)).pipe(
          Effect.as(true),
          Effect.catch((error) => Effect.as(Effect.logWarning("Couldn't remove deleted files, and will try again", error), false))
        )
        if (!removed) return 0
        yield* orDie(sql`DELETE FROM files WHERE ${inList(sql, "id", rows.map((row) => row.id))}`)
        return rows.length
      })

      const sweepStrays = (userId: string) =>
        Effect.gen(function*() {
          const now = yield* Clock.currentTimeMillis
          return yield* storage.olderThan(userId, now - DAY).pipe(Stream.runFoldEffect(() => 0, (count, keys) =>
            Effect.gen(function*() {
              if (keys.length === 0) return count
              const known = new Set((yield* orDie(sql<{ storage_key: string }>`
                SELECT storage_key FROM files WHERE ${inList(sql, "id", keys.map((key) => key.slice(key.indexOf("/") + 1).split(".")[0]!))}
              `)).map((row) => row.storage_key))
              const strays = keys.filter((key) => !known.has(key))
              yield* storage.removeAll(strays)
              return count + strays.length
            })))
        })

      return Files.of({ add, room, discard, save, setCover, attachToLink, saveSnapshot, find, ofItem, purgeOrphans, sweepStrays })
    })
  )
}
