import { Effect, Schema } from "effect"
import type { SqlClient } from "effect/sql"
import type { ItemLink, LinkedItem } from "@aruvi/api/domain/Item"
import { decodeRows, inList } from "../Database.ts"
import { orDie } from "./Changes.ts"
import { toFtsQuery } from "./Search.ts"

/** `[[Title]]` or `[[Title|shown text]]`, as Obsidian and Logseq write them. */
const WIKI_LINK = /\[\[([^[\]\n|]{1,200})(?:\|[^[\]\n]{0,200})?\]\]/g
/** A link to an item's page, such as `/items/01a2…` or `https://aruvi.example.com/items/01a2…`. */
const ITEM_LINK = /\/items\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/g

/** What a note links to: titles in `[[ ]]` and item ids in links to their pages, each once, in order. */
export const linksIn = (note: string) => ({
  titles: [...new Set([...note.matchAll(WIKI_LINK)].map((match) => match[1]!.trim()).filter((title) => title !== ""))],
  ids: [...new Set([...note.matchAll(ITEM_LINK)].map((match) => match[1]!))]
})

const decodeLinked = decodeRows(Schema.Struct({ id: Schema.String, title: Schema.String, type: Schema.String, url: Schema.NullOr(Schema.String) }))

const MAX_LINKS = 50

export const makeLinks = (sql: SqlClient.SqlClient) => {
  const toLinked = (row: { id: string; title: string; type: string; url: string | null }): LinkedItem => ({
    id: row.id,
    title: row.title,
    type: row.type as LinkedItem["type"],
    url: row.url
  })

  /**
   * The items with any of these texts in their title or note, found through the
   * search index so a large library isn't read from end to end. It matches loosely,
   * so callers still compare the text itself. A text without a letter or a digit,
   * such as an emoji, isn't in the index, and then every item is looked at.
   */
  const itemsWith = (column: "title" | "note", texts: ReadonlyArray<string>) =>
    texts.every((text) => /[\p{L}\p{N}]/u.test(text))
      ? sql`items_fts CROSS JOIN items i ON i.seq = items_fts.rowid
        WHERE items_fts MATCH ${`${column} : (${texts.map((text) => toFtsQuery([`"${text.replaceAll("\"", " ")}"`])).join(" OR ")})`}`
      : sql`items i WHERE 1`

  /**
   * The items a note links to. A `[[Title]]` finds the newest item with that
   * title, ignoring case; one that matches nothing comes back with `item: null`.
   */
  const outgoing = Effect.fnUntraced(function*(userId: string, itemId: string, note: string) {
    const { titles, ids } = linksIn(note)
    const links: Array<ItemLink> = []
    for (const title of titles.slice(0, MAX_LINKS)) {
      const [row] = yield* orDie(sql`
        SELECT i.id, i.title, i.type, i.url FROM ${itemsWith("title", [title])}
          AND i.user_id = ${userId} AND i.state != 'trashed' AND i.id != ${itemId} AND i.title = ${title} COLLATE NOCASE
        ORDER BY i.saved_at DESC LIMIT 1
      `).pipe(Effect.flatMap(decodeLinked))
      links.push({ label: title, item: row === undefined ? null : toLinked(row) })
    }
    const byId = ids.length === 0 ? [] : yield* orDie(sql`
      SELECT id, title, type, url FROM items WHERE user_id = ${userId} AND state != 'trashed' AND ${inList(sql, "id", ids.slice(0, MAX_LINKS))}
    `).pipe(Effect.flatMap(decodeLinked))
    for (const id of ids.slice(0, MAX_LINKS)) {
      const row = byId.find((candidate) => candidate.id === id)
      if (row !== undefined && row.id !== itemId) links.push({ label: id, item: toLinked(row) })
    }
    return links
  })

  /** Items whose notes link to this one, by its title in `[[ ]]` or a link to its page. Newest first. */
  const incoming = Effect.fnUntraced(function*(userId: string, item: { readonly id: string; readonly title: string }) {
    const title = item.title.trim().toLowerCase()
    const rows = yield* orDie(sql`
      SELECT i.id, i.title, i.type, i.url FROM ${itemsWith("note", [`/items/${item.id}`, ...(title === "" ? [] : [title])])}
        AND i.user_id = ${userId} AND i.state != 'trashed' AND i.id != ${item.id} AND i.note != '' AND (
          instr(i.note, ${`/items/${item.id}`}) > 0
          ${title === "" ? sql`` : sql`OR instr(lower(i.note), ${`[[${title}]]`}) > 0 OR instr(lower(i.note), ${`[[${title}|`}) > 0`}
        )
      ORDER BY i.saved_at DESC LIMIT ${MAX_LINKS}
    `).pipe(Effect.flatMap(decodeLinked))
    return rows.map(toLinked)
  })

  return { outgoing, incoming }
}
