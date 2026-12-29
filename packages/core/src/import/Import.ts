import { Actor, itemSource } from "@aruvi/api/domain/User"
import { BadRequest } from "@aruvi/api/Errors"
import { type ChangeResult, folderPaths } from "@aruvi/api/domain/Item"
import { normalizeUrl } from "@aruvi/api/urls"
import { Context, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { decodeRows, inList, newId } from "../Database.ts"
import { Jobs } from "../jobs/Jobs.ts"
import type { Recorder } from "../library/Changes.ts"
import type { Caller } from "../library/Changes.ts"
import { Library } from "../library/Library.ts"
import { cleanTag } from "../library/Tags.ts"
import { WriteQuota } from "../WriteQuota.ts"
import { parseImport } from "./Parse.ts"

/** The most links one import takes, so it stays one quick change. */
export const MAX_IMPORT_LINKS = 50_000
/** The largest import file the REST API accepts: `maxFileSize` on its multipart payload. */
export const MAX_IMPORT_SIZE = 64 * 1024 * 1024

/** What importing one link writes, at most: 14 rows for a plain one, and a few more for each tag. */
const ROWS_PER_LINK = 25
/** Links in one part of an import that's spread over days. */
const LINKS_PER_PART = 500
/** The longest part, well under the 2 MB that Cloudflare lets one value be. */
const PART_LENGTH = 500_000

/** One page to import, checked and with its tags cleaned. */
const Page = Schema.Struct({
  key: Schema.String,
  url: Schema.String,
  title: Schema.String,
  note: Schema.String,
  tags: Schema.Array(Schema.String),
  folder: Schema.Array(Schema.String),
  savedAt: Schema.optional(Schema.Finite),
  archived: Schema.Boolean,
  pinned: Schema.Boolean
})
type Page = typeof Page.Type
const Pages = Schema.fromJsonString(Schema.Array(Page))
const encodePages = Schema.encodeSync(Pages)
const decodeParts = decodeRows(Schema.Struct({ seq: Schema.Finite, user_id: Schema.String, actor: Schema.fromJsonString(Actor), links: Pages }))
const encodeActor = Schema.encodeSync(Schema.fromJsonString(Actor))

/** Splits pages into parts that each fit in one row. */
const inParts = (pages: ReadonlyArray<Page>) => {
  const parts: Array<Array<Page>> = []
  let length = 0
  for (const page of pages) {
    const size = page.url.length + page.title.length + page.note.length + 200
    const part = parts.at(-1)
    if (part === undefined || part.length >= LINKS_PER_PART || length + size > PART_LENGTH) {
      parts.push([page])
      length = size
    } else {
      part.push(page)
      length += size
    }
  }
  return parts
}

export interface ImportResult {
  /** Links new to the library. */
  readonly imported: number
  /** Links already saved, which got the file's tags. */
  readonly merged: number
  /** Entries that weren't web addresses, such as `javascript:` bookmarklets. */
  readonly skipped: number
  /** Links that wait for another day, because Cloudflare limits how much can be written in one. */
  readonly later: number
  readonly change: ChangeResult
}

const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`

/** Folder names can't hold a `/`, which separates them in paths. */
const folderName = (name: string) => name.replace(/\//g, "-").replace(/\s+/g, " ").trim().slice(0, 100) || "Untitled folder"

const pathKey = (names: ReadonlyArray<string>) => names.map((name) => name.toLowerCase()).join("/")

const describe = (imported: number, merged: number, skipped: number, later: number) =>
  [
    imported > 0 ? `Imported ${plural(imported, "link")}` : "Imported no new links",
    merged > 0 ? `${plural(merged, "link")} ${merged === 1 ? "was" : "were"} already saved` : undefined,
    skipped > 0 ? `skipped ${skipped.toLocaleString("en-US")} that ${skipped === 1 ? "wasn't a web address" : "weren't web addresses"}` : undefined,
    later > 0 ? `${plural(later, "more link")} will follow by ${later === 1 ? "itself" : "themselves"}, some each day` : undefined
  ].filter((part) => part !== undefined).join("; ")

/**
 * Brings links in from a browser's bookmarks file, another app's CSV or JSON
 * export, or a plain list of addresses,
 * as one change that a single undo takes back. Folders come along; links
 * already saved get the file's tags and keep everything else. When a day's
 * writing is limited, a large file continues over the next days, and each
 * part is a change of its own.
 */
export class Importer extends Context.Service<Importer, {
  readonly importFile: (caller: Caller, text: string) => Effect.Effect<ImportResult, BadRequest>
  /** Carries on with imports that didn't fit in one day, as far as today allows. */
  readonly continueImports: Effect.Effect<void>
  /** Whether a part of an import still waits. */
  readonly waiting: Effect.Effect<boolean>
}>()("aruvi/Importer") {
  static readonly layer = Layer.effect(
    Importer,
    Effect.gen(function*() {
      const library = yield* Library
      const jobs = yield* Jobs
      const sql = yield* SqlClient.SqlClient
      const quota = yield* WriteQuota

      const importFile = Effect.fn("Importer.importFile")(function*(caller: Caller, text: string) {
        const parsed = parseImport(text)
        if (parsed === undefined) {
          return yield* new BadRequest({ message: "Aruvi can import a bookmarks file (.html), a JSON or CSV export with a url column, or a list of web addresses, one a line." })
        }
        // One entry per page; a page listed twice keeps the first entry and every tag.
        const found = new Map<string, Omit<Page, "tags"> & { tags: Set<string> }>()
        let skipped = 0
        for (const entry of parsed) {
          const normalized = normalizeUrl(entry.url)
          if (normalized === undefined) {
            skipped++
            continue
          }
          const tags = entry.tags.map(cleanTag).filter((tag) => tag !== "")
          const seen = found.get(normalized.key)
          if (seen !== undefined) {
            for (const tag of tags) seen.tags.add(tag)
            continue
          }
          found.set(normalized.key, {
            key: normalized.key,
            url: normalized.url,
            title: entry.title.slice(0, 500),
            note: entry.note.slice(0, 200_000),
            tags: new Set(tags),
            folder: entry.folder,
            savedAt: entry.savedAt,
            archived: entry.archived,
            pinned: entry.pinned
          })
        }
        if (found.size === 0) return yield* new BadRequest({ message: "There were no links to import in that file." })
        if (found.size > MAX_IMPORT_LINKS) {
          return yield* new BadRequest({
            message: `That file has ${plural(found.size, "link")}. Aruvi imports up to ${MAX_IMPORT_LINKS.toLocaleString("en-US")} at a time, so split it and import each part.`
          })
        }
        const pages = Array.from(found.values(), (page): Page => ({ ...page, tags: [...page.tags] }))
        const today = pages.slice(0, Math.floor(quota.left() / ROWS_PER_LINK))
        const later = pages.slice(today.length)
        const { result, change } = yield* importPages(caller, today, skipped, later.length)
        for (const part of inParts(later)) {
          yield* sql`INSERT INTO import_parts ${sql.insert({ user_id: caller.userId, actor: encodeActor(caller.actor), links: encodePages(part) })}`.pipe(Effect.orDie)
        }
        return { imported: result.created.length, merged: result.merged, skipped, later: later.length, change }
      })

      const importPages = Effect.fn("Importer.importPages")(function*(caller: Caller, pages: ReadonlyArray<Page>, skipped: number, later: number) {
        const folders = yield* library.listFolders(caller.userId)

        const { result, change } = yield* library.runChange(caller, "import", (recorder) =>
          Effect.gen(function*() {
            const existing = new Map<string, { id: string; title: string }>()
            const keys = pages.map(({ key }) => key)
            for (let i = 0; i < keys.length; i += 1000) {
              const rows = yield* sql<{ id: string; url_key: string; title: string }>`
                SELECT id, url_key, title FROM items WHERE user_id = ${caller.userId} AND ${inList(sql, "url_key", keys.slice(i, i + 1000))}
              `
              for (const row of rows) existing.set(row.url_key, { id: row.id, title: row.title })
            }

            // Folders match existing ones by path, ignoring case; missing ones are made as they're needed.
            const paths = [...folderPaths(folders)]
            const smartIds = new Set(folders.filter((folder) => folder.query !== null).map((folder) => folder.id))
            // Links can't go in smart folders, so a folder with a smart folder's path gets its own name.
            const smartPaths = new Set(paths.filter(([id]) => smartIds.has(id)).map(([, names]) => pathKey(names)))
            const folderIds = new Map(paths.filter(([id]) => !smartIds.has(id)).map(([id, names]) => [pathKey(names), id]))
            const folderFor = Effect.fnUntraced(function*(rec: Recorder, names: ReadonlyArray<string>) {
              let parentId: string | null = null
              const path: Array<string> = []
              for (const raw of names) {
                const plain = folderName(raw)
                // A smart folder's path goes to a regular folder beside it, made once and reused after.
                let name = plain
                for (let n = 1; smartPaths.has(pathKey([...path, name])); n++) name = `${plain} (imported${n === 1 ? "" : ` ${n}`})`
                path.push(name)
                const known = folderIds.get(pathKey(path))
                if (known !== undefined) {
                  parentId = known
                  continue
                }
                const id = newId()
                yield* rec.insertFolder({ id, name, parentId })
                folderIds.set(pathKey(path), id)
                parentId = id
              }
              return parentId
            })

            // Links without a date go above everything already saved, in the file's order.
            let nextSavedAt = yield* recorder.nextSavedAt()
            const created: Array<string> = []
            let merged = 0
            for (const page of pages) {
              const { key, url, tags } = page
              const found = existing.get(key)
              if (found !== undefined) {
                merged++
                if (found.title === "" && page.title !== "") yield* recorder.updateItem(found.id, { title: page.title })
                for (const tag of tags) yield* recorder.setTag(found.id, tag, "person")
                continue
              }
              const id = newId()
              yield* recorder.insertItem({
                id,
                type: "link",
                url,
                urlKey: key,
                title: page.title,
                note: page.note,
                folderId: yield* folderFor(recorder, page.folder),
                source: itemSource(caller.actor),
                savedAt: page.savedAt === undefined ? nextSavedAt++ : Math.min(page.savedAt, recorder.now)
              })
              if (page.archived || page.pinned) {
                yield* recorder.updateItem(id, {
                  ...(page.archived ? { state: "archived" } : {}),
                  ...(page.pinned ? { pinned_at: recorder.now } : {})
                })
              }
              for (const tag of tags) yield* recorder.setTag(id, tag, "person")
              created.push(id)
            }
            return { result: { created, merged }, summary: describe(created.length, merged, skipped, later) }
          }))

        yield* Effect.forEach(result.created, (itemId) => jobs.fetchLink({ userId: caller.userId, itemId }), { discard: true })
        return { result, change }
      })

      const nextPart = sql`SELECT seq, user_id, actor, links FROM import_parts ORDER BY seq LIMIT 1`.pipe(Effect.flatMap(decodeParts), Effect.map((parts) => parts[0]), Effect.orDie)
      const continueImports = Effect.gen(function*() {
        while (true) {
          const part = yield* nextPart
          if (part === undefined || quota.left() < part.links.length * ROWS_PER_LINK) return
          yield* importPages({ userId: part.user_id, actor: part.actor }, part.links, 0, 0)
          // Stopping right before this is fine: the next try finds the links saved already.
          yield* sql`DELETE FROM import_parts WHERE seq = ${part.seq}`.pipe(Effect.orDie)
        }
      })
      const waiting = sql<{ n: number }>`SELECT EXISTS (SELECT 1 FROM import_parts) AS n`.pipe(Effect.map(([row]) => row?.n === 1), Effect.orDie)

      return Importer.of({ importFile, continueImports, waiting })
    })
  )
}
