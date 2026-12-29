import { itemSource } from "@aruvi/api/domain/User"
import { Clock, Context, Effect, FileSystem, Layer, Schema, Stream } from "effect"
import { SqlClient } from "effect/sql"
import { BadRequest, NotFound } from "@aruvi/api/Errors"
import { decodeRows, newId } from "../Database.ts"
import type { ChangeResult, Item } from "@aruvi/api/domain/Item"
import { Jobs } from "../jobs/Jobs.ts"
import { type Caller, itemLabel } from "../library/Changes.ts"
import { KEEP_DELETED_FILES } from "../Platform.ts"
import { Library } from "../library/Library.ts"
import { cleanTag } from "../library/Tags.ts"
import { selectItems } from "../library/Rows.ts"
import { fileUrl } from "@aruvi/api/urls"
import { type Content, FileStorage, StorageBackend, type StorageError } from "./FileStorage.ts"
import { extensionFor, MAX_FILE_SIZE, sniffFile, titleFromName } from "./FileTypes.ts"

/** A file someone gives Aruvi: its bytes, or where an upload was put. A large one is never read into memory. */
export type Given = Uint8Array | { readonly path: string }

export interface SaveFileInput {
  readonly file: Given
  readonly name: string
  readonly title?: string | undefined
  readonly note?: string | undefined
  readonly tags?: ReadonlyArray<string> | undefined
  readonly folderId?: string | null | undefined
}

export interface StoredFile {
  /** The file's bytes, read as the stream is consumed. */
  readonly stream: Stream.Stream<Uint8Array, StorageError>
  readonly mimeType: string
  readonly name: string | null
  readonly size: number
}

const tooLarge = new BadRequest({ message: "Files can be at most 50 MB." })
const unsupported = new BadRequest({ message: "Aruvi saves images and PDFs. That file is neither." })
const notImage = new BadRequest({ message: "A cover has to be an image." })

const decodeFileRows = decodeRows(Schema.Struct({
  storage_key: Schema.String,
  backend: StorageBackend,
  mime_type: Schema.String,
  name: Schema.NullOr(Schema.String),
  size: Schema.Finite
}))
const decodeOrphanRows = decodeRows(Schema.Struct({ id: Schema.String, storage_key: Schema.String, backend: StorageBackend }))

/** Images and PDFs: uploads, links that turn out to be files, snapshots of pages, and serving them back. */
export class Files extends Context.Service<Files, {
  readonly save: (caller: Caller, input: SaveFileInput) => Effect.Effect<{ item: Item; change: ChangeResult }, BadRequest | NotFound>
  /** Uploads an image as a link's cover. The link keeps the file, so undo can switch back to it. */
  readonly setCover: (caller: Caller, itemId: string, file: Given, name: string) => Effect.Effect<{ item: Item; change: ChangeResult }, BadRequest | NotFound>
  /** Turns a saved link into an image or PDF item when its URL serves one. */
  readonly attachToLink: (userId: string, itemId: string, file: Given, url: string) => Effect.Effect<boolean>
  /**
   * Keeps a snapshot of a link's page, replacing any earlier one. The old
   * file goes with the next purge. False when the item is gone or not a link.
   */
  readonly saveSnapshot: (userId: string, itemId: string, html: Uint8Array) => Effect.Effect<boolean>
  readonly read: (userId: string, fileId: string) => Effect.Effect<StoredFile, NotFound>
  /** An item's file for text extraction and AI, with its bytes still to be read. */
  readonly ofItem: (userId: string, itemId: string) => Effect.Effect<{ readonly mimeType: string; readonly size: number; readonly bytes: Effect.Effect<Uint8Array> } | undefined>
  /** Removes stored files whose items were deleted, once they've been kept long enough. */
  readonly purgeOrphans: Effect.Effect<number>
}>()("aruvi/Files") {
  static readonly layer = Layer.effect(
    Files,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const storage = yield* FileStorage
      const library = yield* Library
      const jobs = yield* Jobs
      const orDie = Effect.orDie

      const fs = yield* FileSystem.FileSystem
      /** What was given, with its size and what its first bytes say it is. */
      const look = Effect.fnUntraced(function*(file: Given) {
        if (file instanceof Uint8Array) return { size: file.byteLength, kind: sniffFile(file), content: file satisfies Content as Content }
        const size = Number((yield* fs.stat(file.path)).size)
        const start = yield* Stream.mkUint8Array(fs.stream(file.path, { bytesToRead: 1024 }))
        return { size, kind: sniffFile(start), content: { size, stream: fs.stream(file.path) } satisfies Content as Content }
      }, orDie)

      const store = Effect.fnUntraced(function*(userId: string, file: Given) {
        const { size, kind, content } = yield* look(file)
        if (size > MAX_FILE_SIZE) return yield* tooLarge
        if (kind === undefined) return yield* unsupported
        const fileId = newId()
        const key = `${userId}/${fileId}.${extensionFor(kind.mimeType)}`
        yield* storage.put(key, content, kind.mimeType).pipe(orDie)
        return { fileId, key, kind, size }
      })

      const save = Effect.fn("Files.save")(function*(caller: Caller, input: SaveFileInput) {
        const folderId = (yield* library.resolveFolder(caller.userId, input.folderId)) ?? null
        const stored = yield* store(caller.userId, input.file)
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
                id: stored.fileId,
                user_id: caller.userId,
                item_id: id,
                storage_key: stored.key,
                backend: storage.backend,
                mime_type: stored.kind.mimeType,
                size: stored.size,
                name: input.name.slice(0, 300),
                created_at: recorder.now
              })
            }`
            yield* sql`UPDATE item_content SET fetch_status = 'pending' WHERE item_id = ${id}`
            for (const tag of input.tags ?? []) {
              const clean = cleanTag(tag)
              if (clean !== "") yield* recorder.setTag(id, clean, "person")
            }
            return { result: id, summary: `Saved ${stored.kind.kind === "pdf" ? "the PDF" : "the image"} “${title}”` }
          })
        ).pipe(
          // Nothing points at the stored file if the change failed, so remove it.
          Effect.onError(() => storage.remove(stored.key, storage.backend))
        )
        yield* jobs.extractFile({ userId: caller.userId, itemId: result.result })
        const [item] = yield* orDie(selectItems(caller.userId, [result.result]).pipe(Effect.provideService(SqlClient.SqlClient, sql)))
        return { item: item!, change: result.change }
      })

      const setCover = Effect.fn("Files.setCover")(function*(caller: Caller, shortOrFullId: string, file: Given, name: string) {
        const item = yield* library.getItem(caller.userId, shortOrFullId)
        if (item.type !== "link") return yield* new BadRequest({ message: "Only links have a cover." })
        const { kind, size } = yield* look(file)
        if (kind?.kind !== "image") return yield* (size > MAX_FILE_SIZE ? tooLarge : notImage)
        const stored = yield* store(caller.userId, file)
        const { change } = yield* library.runChange(caller, "update", (recorder) =>
          Effect.gen(function*() {
            yield* sql`INSERT INTO files ${
              sql.insert({
                id: stored.fileId,
                user_id: caller.userId,
                cover_of: item.id,
                storage_key: stored.key,
                backend: storage.backend,
                mime_type: stored.kind.mimeType,
                size: stored.size,
                name: name.slice(0, 300),
                created_at: recorder.now
              })
            }`
            yield* recorder.updateItem(item.id, { cover_url: fileUrl(stored.fileId) })
            return { result: undefined, summary: `Changed the cover of ${itemLabel(item)}` }
          })
        ).pipe(Effect.onError(() => storage.remove(stored.key, storage.backend)))
        const [saved] = yield* orDie(selectItems(caller.userId, [item.id]).pipe(Effect.provideService(SqlClient.SqlClient, sql)))
        return { item: saved!, change }
      })

      const attachToLink = Effect.fn("Files.attachToLink")(function*(userId: string, itemId: string, file: Given, url: string) {
        const stored = yield* store(userId, file).pipe(Effect.option)
        if (stored._tag === "None") return false
        const { fileId, key, kind, size } = stored.value
        const name = new URL(url).pathname.split("/").pop() || null
        const now = yield* Clock.currentTimeMillis
        yield* Effect.gen(function*() {
          yield* sql`
            UPDATE items SET type = ${kind.kind},
              title = CASE WHEN title = '' THEN ${titleFromName(name ?? "") || url} ELSE title END,
              updated_at = ${now}
            WHERE id = ${itemId} AND user_id = ${userId}
          `
          yield* sql`INSERT INTO files ${
            sql.insert({
              id: fileId,
              user_id: userId,
              item_id: itemId,
              storage_key: key,
              backend: storage.backend,
              mime_type: kind.mimeType,
              size,
              name,
              created_at: now
            })
          } ON CONFLICT DO NOTHING`
        }).pipe(sql.withTransaction, Effect.onError(() => storage.remove(key, storage.backend)), orDie)
        yield* jobs.extractFile({ userId, itemId })
        return true
      })

      const saveSnapshot = Effect.fn("Files.saveSnapshot")(function*(userId: string, itemId: string, html: Uint8Array) {
        const fileId = newId()
        const key = `${userId}/${fileId}.html`
        yield* storage.put(key, html, "text/html").pipe(orDie)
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
              backend: storage.backend,
              mime_type: "text/html",
              size: html.byteLength,
              name: `${titleFromName(item.title).slice(0, 80) || "page"}.html`,
              created_at: now
            })
          }`
          return true
        }).pipe(sql.withTransaction, orDie)
        if (!saved) yield* storage.remove(key, storage.backend)
        return saved
      })

      const fileRow = (userId: string, where: { fileId?: string; itemId?: string }) =>
        sql`
          SELECT f.storage_key, f.backend, f.mime_type, f.name, f.size FROM files f
          WHERE f.user_id = ${userId} AND ${where.fileId !== undefined ? sql`f.id = ${where.fileId}` : sql`f.item_id = ${where.itemId!} AND f.kind = 'original'`}
        `.pipe(orDie, Effect.flatMap(decodeFileRows), Effect.map((rows) => rows[0]))

      const read = Effect.fn("Files.read")(function*(userId: string, fileId: string) {
        const row = yield* fileRow(userId, { fileId })
        if (row === undefined) return yield* new NotFound({ message: "That file isn't in your library." })
        const stream = yield* storage.get(row.storage_key, row.backend).pipe(
          Effect.mapError(() => new NotFound({ message: "That file is missing from storage." }))
        )
        return { stream, mimeType: row.mime_type, name: row.name, size: row.size }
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
          bytes: storage.get(row.storage_key, row.backend).pipe(Effect.flatMap(read), orDie)
        }
      })

      const purgeOrphans = Effect.gen(function*() {
        const now = yield* Clock.currentTimeMillis
        yield* orDie(sql`UPDATE files SET deleted_at = ${now} WHERE item_id IS NULL AND cover_of IS NULL AND deleted_at IS NULL`)
        const rows = yield* orDie(sql`
          SELECT id, storage_key, backend FROM files
          WHERE item_id IS NULL AND cover_of IS NULL AND deleted_at <= ${now - KEEP_DELETED_FILES} LIMIT 500
        `).pipe(Effect.flatMap(decodeOrphanRows))
        for (const row of rows) {
          yield* storage.remove(row.storage_key, row.backend)
          yield* orDie(sql`DELETE FROM files WHERE id = ${row.id}`)
        }
        return rows.length
      })

      return Files.of({ save, setCover, attachToLink, saveSnapshot, read, ofItem, purgeOrphans })
    })
  )
}
