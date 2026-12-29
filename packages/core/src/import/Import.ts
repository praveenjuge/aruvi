import { itemSource } from "@aruvi/api/domain/User"
import { BadRequest } from "@aruvi/api/Errors"
import { type ChangeResult, folderPaths } from "@aruvi/api/domain/Item"
import { normalizeUrl } from "@aruvi/api/urls"
import { Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { inList, newId } from "../Database.ts"
import { Jobs } from "../jobs/Jobs.ts"
import type { Recorder } from "../library/Changes.ts"
import type { Caller } from "../library/Changes.ts"
import { Library } from "../library/Library.ts"
import { cleanTag } from "../library/Tags.ts"
import { type ImportEntry, parseImport } from "./Parse.ts"

/** The most links one import takes, so it stays one quick change. */
export const MAX_IMPORT_LINKS = 50_000
/** The largest import file the REST API accepts: `maxFileSize` on its multipart payload. */
export const MAX_IMPORT_SIZE = 64 * 1024 * 1024

export interface ImportResult {
  /** Links new to the library. */
  readonly imported: number
  /** Links already saved, which got the file's tags. */
  readonly merged: number
  /** Entries that weren't web addresses, such as `javascript:` bookmarklets. */
  readonly skipped: number
  readonly change: ChangeResult
}

const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`

/** Folder names can't hold a `/`, which separates them in paths. */
const folderName = (name: string) => name.replace(/\//g, "-").replace(/\s+/g, " ").trim().slice(0, 100) || "Untitled folder"

const pathKey = (names: ReadonlyArray<string>) => names.map((name) => name.toLowerCase()).join("/")

const describe = (imported: number, merged: number, skipped: number) =>
  [
    imported > 0 ? `Imported ${plural(imported, "link")}` : "Imported no new links",
    merged > 0 ? `${plural(merged, "link")} ${merged === 1 ? "was" : "were"} already saved` : undefined,
    skipped > 0 ? `skipped ${skipped.toLocaleString("en-US")} that ${skipped === 1 ? "wasn't a web address" : "weren't web addresses"}` : undefined
  ].filter((part) => part !== undefined).join("; ")

/**
 * Brings links in from a browser's bookmarks file, another app's CSV or JSON
 * export, or a plain list of addresses,
 * as one change that a single undo takes back. Folders come along; links
 * already saved get the file's tags and keep everything else.
 */
export class Importer extends Context.Service<Importer, {
  readonly importFile: (caller: Caller, text: string) => Effect.Effect<ImportResult, BadRequest>
}>()("aruvi/Importer") {
  static readonly layer = Layer.effect(
    Importer,
    Effect.gen(function*() {
      const library = yield* Library
      const jobs = yield* Jobs

      const importFile = Effect.fn("Importer.importFile")(function*(caller: Caller, text: string) {
        const parsed = parseImport(text)
        if (parsed === undefined) {
          return yield* new BadRequest({ message: "Aruvi can import a bookmarks file (.html), a JSON or CSV export with a url column, or a list of web addresses, one a line." })
        }
        // One entry per page; a page listed twice keeps the first entry and every tag.
        const pages = new Map<string, { entry: ImportEntry; url: string; tags: Set<string> }>()
        let skipped = 0
        for (const entry of parsed) {
          const normalized = normalizeUrl(entry.url)
          if (normalized === undefined) {
            skipped++
            continue
          }
          const tags = entry.tags.map(cleanTag).filter((tag) => tag !== "")
          const seen = pages.get(normalized.key)
          if (seen === undefined) pages.set(normalized.key, { entry, url: normalized.url, tags: new Set(tags) })
          else for (const tag of tags) seen.tags.add(tag)
        }
        if (pages.size === 0) return yield* new BadRequest({ message: "There were no links to import in that file." })
        if (pages.size > MAX_IMPORT_LINKS) {
          return yield* new BadRequest({
            message: `That file has ${plural(pages.size, "link")}. Aruvi imports up to ${MAX_IMPORT_LINKS.toLocaleString("en-US")} at a time, so split it and import each part.`
          })
        }
        const folders = yield* library.listFolders(caller.userId)

        const { result, change } = yield* library.runChange(caller, "import", (recorder) =>
          Effect.gen(function*() {
            const sql = yield* SqlClient.SqlClient
            const existing = new Map<string, { id: string; title: string }>()
            const keys = [...pages.keys()]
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
            for (const [key, { entry, url, tags }] of pages) {
              const found = existing.get(key)
              if (found !== undefined) {
                merged++
                if (found.title === "" && entry.title !== "") yield* recorder.updateItem(found.id, { title: entry.title.slice(0, 500) })
                for (const tag of tags) yield* recorder.setTag(found.id, tag, "person")
                continue
              }
              const id = newId()
              yield* recorder.insertItem({
                id,
                type: "link",
                url,
                urlKey: key,
                title: entry.title.slice(0, 500),
                note: entry.note.slice(0, 200_000),
                folderId: yield* folderFor(recorder, entry.folder),
                source: itemSource(caller.actor),
                savedAt: entry.savedAt === undefined ? nextSavedAt++ : Math.min(entry.savedAt, recorder.now)
              })
              if (entry.archived || entry.pinned) {
                yield* recorder.updateItem(id, {
                  ...(entry.archived ? { state: "archived" } : {}),
                  ...(entry.pinned ? { pinned_at: recorder.now } : {})
                })
              }
              for (const tag of tags) yield* recorder.setTag(id, tag, "person")
              created.push(id)
            }
            return { result: { created, merged }, summary: describe(created.length, merged, skipped) }
          }))

        yield* Effect.forEach(result.created, (itemId) => jobs.fetchLink({ userId: caller.userId, itemId }), { discard: true })
        return { imported: result.created.length, merged: result.merged, skipped, change }
      })

      return Importer.of({ importFile })
    })
  )
}
