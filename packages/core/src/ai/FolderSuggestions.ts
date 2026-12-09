import { BadRequest } from "@aruvi/api/Errors"
import { Effect, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { decodeRows } from "../Database.ts"
import type { Library } from "../library/Library.ts"
import { Ai } from "./Ai.ts"
import { AiSettings } from "./AiSettings.ts"

/** Loose items looked at for one round of suggestions, newest first. */
export const SUGGEST_ITEMS = 200
/** A suggestion needs at least this many items. */
const MIN_ITEMS = 3

export interface FolderSuggestion {
  readonly name: string
  /** The person's own top-level folder of that name, when AI picked one they have. */
  readonly folderId: string | null
  readonly itemIds: ReadonlyArray<string>
  /** A few of its items' titles, to show what it holds. */
  readonly titles: ReadonlyArray<string>
}

const decodeLoose = decodeRows(Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  url: Schema.NullOr(Schema.String),
  site_name: Schema.NullOr(Schema.String),
  tags: Schema.NullOr(Schema.String)
}))

const hostOf = (url: string | null) => {
  if (url === null) return null
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return null
  }
}

/**
 * Asks AI to group the person's unfiled items into a few folders. Nothing
 * changes: the person creates the ones they like, each one undoable.
 */
export const suggestFolders = Effect.fn("FolderSuggestions.suggest")(function*(library: Library["Service"], userId: string) {
  const ai = yield* (yield* AiSettings).resolved
  if (ai === undefined) return yield* new BadRequest({ message: "Folder suggestions need AI. An admin can set it up in Settings › Admin." })
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql`
    SELECT i.id, i.title, i.url, i.site_name,
      (SELECT group_concat(t.name, ',') FROM item_tags it JOIN tags t ON t.id = it.tag_id WHERE it.item_id = i.id) AS tags
    FROM items i WHERE i.user_id = ${userId} AND i.state = 'active' AND i.folder_id IS NULL
    ORDER BY i.saved_at DESC LIMIT ${SUGGEST_ITEMS}
  `.pipe(Effect.orDie, Effect.flatMap(decodeLoose))
  if (rows.length < MIN_ITEMS * 2) return [] as ReadonlyArray<FolderSuggestion>
  const folders = (yield* library.listFolders(userId)).filter((folder) => folder.parentId === null && folder.query === null)
  const service = yield* Ai
  const result = yield* service.group(ai, {
    items: rows.map((row) => ({
      title: row.title || row.url || "Untitled",
      site: row.site_name ?? hostOf(row.url),
      tags: row.tags === null ? [] : row.tags.split(",")
    })),
    folders: folders.map((folder) => folder.name)
  }).pipe(Effect.mapError((error) => new BadRequest({ message: error.message })))
  yield* service.recordUsage(userId, "folders", result.tokens)
  // Each item goes in one suggestion at most, and only items that were asked about.
  const taken = new Set<number>()
  const suggestions: Array<FolderSuggestion> = []
  for (const folder of result.folders) {
    const name = folder.name.replace(/[/\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60)
    const picked = [...new Set(folder.items)].filter((n) => Number.isInteger(n) && n >= 0 && n < rows.length && !taken.has(n))
    if (name === "" || picked.length < MIN_ITEMS || suggestions.some((s) => s.name.toLowerCase() === name.toLowerCase())) continue
    for (const n of picked) taken.add(n)
    suggestions.push({
      name,
      folderId: folders.find((existing) => existing.name.toLowerCase() === name.toLowerCase())?.id ?? null,
      itemIds: picked.map((n) => rows[n]!.id),
      titles: picked.slice(0, 3).map((n) => {
        const title = rows[n]!.title || rows[n]!.url || "Untitled"
        return title.length > 50 ? `${title.slice(0, 49).trimEnd()}…` : title
      })
    })
    if (suggestions.length === 6) break
  }
  return suggestions as ReadonlyArray<FolderSuggestion>
})
