import { Effect } from "effect"
import { SqlClient, type Statement } from "effect/sql"
import type { ItemPage } from "@aruvi/api/domain/Item"
import { parseSearch, type SearchFilters } from "@aruvi/api/domain/SearchQuery"
import { nearestItems } from "../ai/Vectors.ts"
import { decodeItemRows, hydrateItems, itemColumnsSql, itemJoinsSql } from "./Rows.ts"

export interface SearchInput {
  readonly query: string
  /** Show only items filed directly in this folder. */
  readonly folderId?: string | null | undefined
  /** The folders each `folder:` filter names. Items in them or their subfolders match. */
  readonly folderRoots?: ReadonlyArray<ReadonlyArray<string>> | undefined
  /**
   * A smart folder's saved search. Its words and filters hold as well as the
   * query's, so a query narrows it and never widens it.
   */
  readonly scope?: string | undefined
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

/**
 * Keyword matches joined to their items. `CROSS JOIN` makes SQLite read the
 * full-text matches first: left to choose, it can walk every item and run
 * the match once per row, which is many times slower on a large library.
 */
const matchJoin = "items_fts CROSS JOIN items i ON i.seq = items_fts.rowid"

/** Each word matches as a prefix; quoted phrases match exactly. Safe for FTS5 syntax. */
export const toFtsQuery = (words: ReadonlyArray<string>) =>
  words
    .map((word) => {
      const phrase = word.startsWith('"') && word.endsWith('"') && word.length > 1
      // FTS5 ends a string at a NUL, so control characters go along with quotes.
      const text = (phrase ? word.slice(1, -1) : word).replace(/["\p{Cc}]/gu, " ").trim()
      if (text === "") return undefined
      return phrase ? `"${text}"` : `"${text}"*`
    })
    .filter((term): term is string => term !== undefined)
    .join(" ")

/** The words to match: a smart folder's and the query's, all of them. */
export const searchWords = (filters: SearchFilters, input: SearchInput) =>
  input.scope === undefined ? filters.words : [...parseSearch(input.scope).words, ...filters.words]

/** SQL conditions for every filter except the words. */
export const filterConditions = (
  sql: SqlClient.SqlClient,
  userId: string,
  filters: SearchFilters,
  input: SearchInput
): Array<Statement.Fragment> => {
  const scope = input.scope === undefined ? undefined : parseSearch(input.scope)
  const conditions: Array<Statement.Fragment> = [sql`i.user_id = ${userId}`]
  // A smart folder shows active items unless its search says otherwise, and a query can't change that.
  const scopeState = scope === undefined ? undefined : scope.state ?? "active"
  conditions.push(sql`i.state = ${scopeState ?? filters.state ?? input.state ?? "active"}`)
  if (scopeState !== undefined && filters.state !== undefined && scopeState !== filters.state) conditions.push(sql`0`)
  if (input.folderId !== undefined) {
    conditions.push(input.folderId === null ? sql`i.folder_id IS NULL` : sql`i.folder_id = ${input.folderId}`)
  }
  for (const roots of input.folderRoots ?? []) {
    conditions.push(roots.length === 0 ? sql`0` : sql`i.folder_id IN (
      WITH RECURSIVE tree(id) AS (
        SELECT id FROM folders WHERE user_id = ${userId} AND ${sql.in("id", roots)}
        UNION ALL SELECT f.id FROM folders f JOIN tree ON f.parent_id = tree.id
      ) SELECT id FROM tree
    )`)
  }
  for (const set of scope === undefined ? [filters] : [scope, filters]) conditions.push(...itemFilters(sql, set))
  return conditions
}

/** Read later, pinned, type, tag, site and date conditions for one set of filters. */
const itemFilters = (sql: SqlClient.SqlClient, filters: SearchFilters): Array<Statement.Fragment> => {
  const conditions: Array<Statement.Fragment> = []
  if (filters.later) conditions.push(sql`i.read_later_at IS NOT NULL`)
  if (filters.pinned) conditions.push(sql`i.pinned_at IS NOT NULL`)
  if (filters.types.length > 0) conditions.push(sql.in("i.type", filters.types))
  for (const tag of filters.tags) {
    conditions.push(sql`EXISTS (
      SELECT 1 FROM item_tags it JOIN tags t ON t.id = it.tag_id
      WHERE it.item_id = i.id AND t.name = ${tag}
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
  const fts = toFtsQuery(searchWords(filters, input))
  if (fts === "") return [] as Array<KeywordHit>
  const rows = yield* sql<{ id: string }>`
    SELECT i.id FROM ${sql.literal(matchJoin)}
    WHERE items_fts MATCH ${fts} AND ${sql.and(filterConditions(sql, userId, filters, input))}
    ORDER BY bm25(items_fts, 10.0, 4.0, 4.0, 1.0, 6.0), i.saved_at DESC
    LIMIT ${limit}
  `
  return rows.map((row, rank) => ({ id: row.id, rank }))
})

/** A query's embedding, for matching items by meaning. */
export interface QueryVector {
  readonly model: string
  readonly vector: ReadonlyArray<number>
}

/** How many matches of each kind the hybrid ranking looks at. */
const hybridDepth = 200
/** Reciprocal rank fusion constant: higher flattens the difference between ranks. */
const rrfK = 60
/** Cosine distance past which a passage is too far from the query to count. */
const maxDistance = 0.75

/**
 * Merges keyword and meaning matches with reciprocal rank fusion, so an item
 * either kind ranks well comes first, and one both rank well comes before both.
 */
const hybridIds = Effect.fnUntraced(function*(
  userId: string,
  filters: ReturnType<typeof parseSearch>,
  input: SearchInput,
  semantic: QueryVector
) {
  const sql = yield* SqlClient.SqlClient
  const keyword = yield* keywordHits(userId, filters, input, hybridDepth)
  const near = (yield* nearestItems({
    userId,
    model: semantic.model,
    vector: semantic.vector,
    conditions: sql.and(filterConditions(sql, userId, filters, input)),
    limit: hybridDepth
  })).filter((hit) => hit.distance <= maxDistance)
  const scores = new Map<string, number>()
  keyword.forEach((hit) => scores.set(hit.id, (scores.get(hit.id) ?? 0) + 1 / (rrfK + hit.rank + 1)))
  near.forEach((hit, rank) => scores.set(hit.id, (scores.get(hit.id) ?? 0) + 1 / (rrfK + rank + 1)))
  return [...scores].sort((a, b) => b[1] - a[1]).map(([id]) => id)
})

/**
 * Browsing (no words) lists items newest first. With words, items are ranked
 * by keyword relevance, with title and tags counting most, merged with
 * matches by meaning when the library has embeddings.
 */
export const searchItems = Effect.fnUntraced(function*(userId: string, input: SearchInput, semantic?: QueryVector) {
  const sql = yield* SqlClient.SqlClient
  const filters = parseSearch(input.query)
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200)
  const offset = Math.max(input.offset ?? 0, 0)
  const conditions = sql.and(filterConditions(sql, userId, filters, input))
  const fts = toFtsQuery(searchWords(filters, input))

  if (fts !== "" && semantic !== undefined) {
    const ids = yield* hybridIds(userId, filters, input, semantic)
    const pageIds = ids.slice(offset, offset + limit)
    const rows = pageIds.length === 0 ? [] : yield* sql`
      SELECT ${sql.literal(itemColumnsSql)} FROM items i ${sql.literal(itemJoinsSql)}
      WHERE i.user_id = ${userId} AND ${sql.in("i.id", pageIds)}
    `.pipe(Effect.flatMap(decodeItemRows))
    const order = new Map(pageIds.map((id, index) => [id, index]))
    const items = yield* hydrateItems([...rows].sort((a, b) => order.get(a.id)! - order.get(b.id)!))
    return {
      items,
      total: ids.length,
      nextOffset: offset + pageIds.length < ids.length ? offset + pageIds.length : null
    } satisfies ItemPage
  }

  const [rows, total] = fts === ""
    ? yield* Effect.all([
      sql`
        SELECT ${sql.literal(itemColumnsSql)} FROM items i ${sql.literal(itemJoinsSql)}
        WHERE ${conditions} ORDER BY i.saved_at DESC, i.seq DESC LIMIT ${limit} OFFSET ${offset}
      `.pipe(Effect.flatMap(decodeItemRows)),
      sql<{ n: number }>`SELECT COUNT(*) AS n FROM items i WHERE ${conditions}`
    ])
    : yield* Effect.all([
      sql`
        SELECT ${sql.literal(itemColumnsSql)} FROM ${sql.literal(matchJoin)}
        ${sql.literal(itemJoinsSql)}
        WHERE items_fts MATCH ${fts} AND ${conditions}
        ORDER BY bm25(items_fts, 10.0, 4.0, 4.0, 1.0, 6.0), i.saved_at DESC LIMIT ${limit} OFFSET ${offset}
      `.pipe(Effect.flatMap(decodeItemRows)),
      sql<{ n: number }>`
        SELECT COUNT(*) AS n FROM ${sql.literal(matchJoin)}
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

/** How many items a search matches by keywords and filters, for a smart folder's count. */
export const countItems = Effect.fnUntraced(function*(userId: string, input: SearchInput) {
  const sql = yield* SqlClient.SqlClient
  const filters = parseSearch(input.query)
  const conditions = sql.and(filterConditions(sql, userId, filters, input))
  const fts = toFtsQuery(searchWords(filters, input))
  const [row] = fts === ""
    ? yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM items i WHERE ${conditions}`
    : yield* sql<{ n: number }>`
      SELECT COUNT(*) AS n FROM ${sql.literal(matchJoin)}
      WHERE items_fts MATCH ${fts} AND ${conditions}
    `
  return row?.n ?? 0
})
