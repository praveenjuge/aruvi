import { Effect } from "effect"
import { SqlClient, type Statement } from "effect/sql"
import type { ItemPage } from "../domain/Item.ts"
import { parseSearch, type SearchFilters } from "../domain/SearchQuery.ts"
import { hydrateItems, itemColumnsSql, itemJoinsSql, type ItemRow } from "./Rows.ts"

export interface SearchInput {
  readonly query: string
  /** Show only items filed directly in this folder. */
  readonly folderId?: string | null | undefined
  /** Which items to look at when the query has no `is:` filter. Defaults to active. */
  readonly state?: "active" | "archived" | "trashed" | undefined
  readonly offset?: number | undefined
  readonly limit?: number | undefined
}

/** Ranked keyword matches for the hybrid search to merge with vector matches. */
export interface KeywordHit {
  readonly id: string
  readonly rank: number
}

/** Each word matches as a prefix; quoted phrases match exactly. Safe for FTS5 syntax. */
export const toFtsQuery = (words: ReadonlyArray<string>) =>
  words
    .map((word) => {
      const phrase = word.startsWith('"') && word.endsWith('"') && word.length > 1
      const text = (phrase ? word.slice(1, -1) : word).replace(/"/g, " ").trim()
      if (text === "") return undefined
      return phrase ? `"${text}"` : `"${text}"*`
    })
    .filter((term): term is string => term !== undefined)
    .join(" ")

/** SQL conditions for every filter except the words. */
export const filterConditions = (
  sql: SqlClient.SqlClient,
  userId: string,
  filters: SearchFilters,
  input: SearchInput
): Array<Statement.Fragment> => {
  const conditions: Array<Statement.Fragment> = [sql`i.user_id = ${userId}`]
  conditions.push(sql`i.state = ${filters.state ?? input.state ?? "active"}`)
  if (input.folderId !== undefined) {
    conditions.push(input.folderId === null ? sql`i.folder_id IS NULL` : sql`i.folder_id = ${input.folderId}`)
  }
  if (filters.types.length > 0) conditions.push(sql.in("i.type", filters.types))
  for (const tag of filters.tags) {
    conditions.push(sql`EXISTS (
      SELECT 1 FROM item_tags it JOIN tags t ON t.id = it.tag_id
      WHERE it.item_id = i.id AND t.name = ${tag}
    )`)
  }
  for (const folder of filters.folders) {
    conditions.push(sql`i.folder_id IN (
      WITH RECURSIVE tree(id) AS (
        SELECT id FROM folders WHERE user_id = ${userId} AND name = ${folder} COLLATE NOCASE
        UNION ALL SELECT f.id FROM folders f JOIN tree ON f.parent_id = tree.id
      ) SELECT id FROM tree
    )`)
  }
  if (filters.sites.length > 0) {
    conditions.push(sql.or(filters.sites.map((site) => sql`(i.url_key = ${site} OR i.url_key LIKE ${site + "/%"} OR i.url_key LIKE ${"%." + site + "%"})`)))
  }
  if (filters.before !== undefined) conditions.push(sql`i.saved_at < ${filters.before}`)
  if (filters.after !== undefined) conditions.push(sql`i.saved_at >= ${filters.after}`)
  return conditions
}

/** Keyword matches in rank order, at most `limit`. */
export const keywordHits = Effect.fnUntraced(function*(
  userId: string,
  filters: SearchFilters,
  input: SearchInput,
  limit: number
) {
  const sql = yield* SqlClient.SqlClient
  const fts = toFtsQuery(filters.words)
  if (fts === "") return [] as Array<KeywordHit>
  const rows = yield* sql<{ id: string }>`
    SELECT i.id FROM items_fts JOIN items i ON i.seq = items_fts.rowid
    WHERE items_fts MATCH ${fts} AND ${sql.and(filterConditions(sql, userId, filters, input))}
    ORDER BY bm25(items_fts, 10.0, 4.0, 4.0, 1.0, 6.0), i.saved_at DESC
    LIMIT ${limit}
  `
  return rows.map((row, rank) => ({ id: row.id, rank }))
})

/**
 * Browsing (no words) lists items newest first. With words, items are ranked
 * by keyword relevance, with title and tags counting most.
 */
export const searchItems = Effect.fnUntraced(function*(userId: string, input: SearchInput) {
  const sql = yield* SqlClient.SqlClient
  const filters = parseSearch(input.query)
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200)
  const offset = Math.max(input.offset ?? 0, 0)
  const conditions = sql.and(filterConditions(sql, userId, filters, input))
  const fts = toFtsQuery(filters.words)

  const [rows, total] = fts === ""
    ? yield* Effect.all([
      sql<ItemRow>`
        SELECT ${sql.literal(itemColumnsSql)} FROM items i ${sql.literal(itemJoinsSql)}
        WHERE ${conditions} ORDER BY i.saved_at DESC, i.seq DESC LIMIT ${limit} OFFSET ${offset}
      `,
      sql<{ n: number }>`SELECT COUNT(*) AS n FROM items i WHERE ${conditions}`
    ])
    : yield* Effect.all([
      sql<ItemRow>`
        SELECT ${sql.literal(itemColumnsSql)} FROM items_fts JOIN items i ON i.seq = items_fts.rowid
        ${sql.literal(itemJoinsSql)}
        WHERE items_fts MATCH ${fts} AND ${conditions}
        ORDER BY bm25(items_fts, 10.0, 4.0, 4.0, 1.0, 6.0), i.saved_at DESC LIMIT ${limit} OFFSET ${offset}
      `,
      sql<{ n: number }>`
        SELECT COUNT(*) AS n FROM items_fts JOIN items i ON i.seq = items_fts.rowid
        WHERE items_fts MATCH ${fts} AND ${conditions}
      `
    ])
  const items = yield* hydrateItems(rows)
  const count = total[0]?.n ?? 0
  return {
    items,
    total: count,
    nextOffset: offset + items.length < count ? offset + items.length : null
  } satisfies ItemPage
})
