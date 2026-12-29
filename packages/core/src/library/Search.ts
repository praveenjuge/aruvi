import { Effect } from "effect"
import { SqlClient, type Statement } from "effect/sql"
import type { ItemPage, ItemSort } from "@aruvi/api/domain/Item"
import { type Matches, parseSearch, type SearchFilters } from "@aruvi/api/domain/SearchQuery"
import { nearestItems } from "../ai/Vectors.ts"
import { inList } from "../Database.ts"
import { decodeItemRows, hydrateItems, itemColumnsSql, itemJoinsSql } from "./Rows.ts"

export interface SearchInput {
  readonly query: string
  /** Show only items filed directly in this folder. */
  readonly folderId?: string | null | undefined
  /** The folders each `folder:` filter names. Items in them or their subfolders match. */
  readonly folderRoots?: ReadonlyArray<ReadonlyArray<string>> | undefined
  /** The folders each `-folder:` filter names. Items in them or their subfolders are left out. */
  readonly notFolderRoots?: ReadonlyArray<ReadonlyArray<string>> | undefined
  /**
   * A smart folder's saved search. Its words and filters hold as well as the
   * query's, so a query narrows it and never widens it.
   */
  readonly scope?: string | undefined
  /** Which items to look at when the query has no `is:` filter. Defaults to active. */
  readonly state?: "active" | "archived" | "trashed" | undefined
  /** The list's order. Without one, words rank the best matches first and browsing lists newest first. */
  readonly sort?: ItemSort | undefined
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
  const tree = (roots: ReadonlyArray<string>) => sql`i.folder_id IN (
    WITH RECURSIVE tree(id) AS (
      SELECT id FROM folders WHERE user_id = ${userId} AND ${inList(sql, "id", roots)}
      UNION ALL SELECT f.id FROM folders f JOIN tree ON f.parent_id = tree.id
    ) SELECT id FROM tree
  )`
  for (const roots of input.folderRoots ?? []) conditions.push(roots.length === 0 ? sql`0` : tree(roots))
  for (const roots of input.notFolderRoots ?? []) {
    if (roots.length > 0) conditions.push(sql`(i.folder_id IS NULL OR NOT ${tree(roots)})`)
  }
  for (const set of scope === undefined ? [filters] : [scope, filters]) conditions.push(...itemFilters(sql, set))
  return conditions
}

/** Date conditions and what one set of filters asks for and leaves out. */
const itemFilters = (sql: SqlClient.SqlClient, filters: SearchFilters): Array<Statement.Fragment> => [
  ...matchConditions(sql, filters),
  ...matchConditions(sql, filters.not).map((condition) => sql`NOT ${condition}`),
  ...(filters.before === undefined ? [] : [sql`i.saved_at < ${filters.before}`]),
  ...(filters.after === undefined ? [] : [sql`i.saved_at >= ${filters.after}`])
]

/** One condition per filter an item has to match: read later, pinned, untagged, unfiled, type, tag and site. */
const matchConditions = (sql: SqlClient.SqlClient, filters: Matches): Array<Statement.Fragment> => {
  const conditions: Array<Statement.Fragment> = []
  if (filters.later) conditions.push(sql`(i.read_later_at IS NOT NULL)`)
  if (filters.pinned) conditions.push(sql`(i.pinned_at IS NOT NULL)`)
  if (filters.highlighted) conditions.push(sql`EXISTS (SELECT 1 FROM highlights h WHERE h.item_id = i.id)`)
  if (filters.reminder) conditions.push(sql`(i.remind_at IS NOT NULL)`)
  if (filters.broken) conditions.push(sql`EXISTS (SELECT 1 FROM item_content bc WHERE bc.item_id = i.id AND bc.broken_at IS NOT NULL)`)
  if (filters.untagged) conditions.push(sql`NOT EXISTS (SELECT 1 FROM item_tags it WHERE it.item_id = i.id)`)
  if (filters.unfiled) conditions.push(sql`(i.folder_id IS NULL)`)
  if (filters.types.length > 0) conditions.push(sql`(${inList(sql, "i.type", filters.types)})`)
  // A tag finds the tags nested in it too: `tag:dev` finds `dev/rust`.
  for (const tag of filters.tags) {
    conditions.push(sql`EXISTS (
      SELECT 1 FROM item_tags it JOIN tags t ON t.id = it.tag_id
      WHERE it.item_id = i.id AND instr(t.name || '/', ${`${tag}/`}) = 1
    )`)
  }
  if (filters.sites.length > 0) {
    // Notes have no address, and checking for that first keeps `-site:` from leaving them out.
    // Not LIKE: SQLite on Cloudflare takes patterns of at most 50 bytes, and a site can be longer.
    conditions.push(sql`(i.url_key IS NOT NULL AND EXISTS (
      SELECT 1 FROM json_each(${JSON.stringify(filters.sites.map((site) => site.toLowerCase()))}) site
      WHERE lower(i.url_key) = site.value
        OR instr(lower(i.url_key), site.value || '/') = 1
        OR instr(lower(i.url_key), '.' || site.value) > 0
    ))`)
  }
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

/** How each sort orders items. Untitled items and notes without a site go last. */
const orderSql: Record<ItemSort, string> = {
  newest: "i.saved_at DESC, i.seq DESC",
  oldest: "i.saved_at ASC, i.seq ASC",
  title: "i.title = '', i.title COLLATE NOCASE, i.saved_at DESC, i.seq DESC",
  site: "i.url_key IS NULL, i.url_key, i.saved_at DESC, i.seq DESC",
  updated: "i.updated_at DESC, i.seq DESC"
}

/**
 * The ids of a list in its order, `limit` from `offset`, and how many match
 * in all. Browsing (no words) lists items newest first. With words, items
 * are ranked by keyword relevance, with title and tags counting most, merged
 * with matches by meaning when the library has embeddings. A `sort` puts the
 * same matches in its order instead.
 */
const orderedIds = Effect.fnUntraced(function*(
  userId: string,
  input: SearchInput,
  semantic: QueryVector | undefined,
  offset: number,
  limit: number
) {
  const sql = yield* SqlClient.SqlClient
  const filters = parseSearch(input.query)
  const conditions = sql.and(filterConditions(sql, userId, filters, input))
  const fts = toFtsQuery(searchWords(filters, input))
  const order = input.sort === undefined ? undefined : sql.literal(orderSql[input.sort])

  if (fts !== "" && semantic !== undefined) {
    const ids = yield* hybridIds(userId, filters, input, semantic)
    if (order === undefined || ids.length === 0) return { ids: ids.slice(offset, offset + limit), total: ids.length }
    const rows = yield* sql<{ id: string }>`
      SELECT i.id FROM items i WHERE i.user_id = ${userId} AND ${inList(sql, "i.id", ids)}
      ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}
    `
    return { ids: rows.map((row) => row.id), total: ids.length }
  }

  const [rows, total] = fts === ""
    ? yield* Effect.all([
      sql<{ id: string }>`
        SELECT i.id FROM items i WHERE ${conditions}
        ORDER BY ${order ?? sql.literal(orderSql.newest)} LIMIT ${limit} OFFSET ${offset}
      `,
      sql<{ n: number }>`SELECT COUNT(*) AS n FROM items i WHERE ${conditions}`
    ])
    : yield* Effect.all([
      sql<{ id: string }>`
        SELECT i.id FROM ${sql.literal(matchJoin)}
        WHERE items_fts MATCH ${fts} AND ${conditions}
        ORDER BY ${order ?? sql.literal("bm25(items_fts, 10.0, 4.0, 4.0, 1.0, 6.0), i.saved_at DESC")}
        LIMIT ${limit} OFFSET ${offset}
      `,
      sql<{ n: number }>`
        SELECT COUNT(*) AS n FROM ${sql.literal(matchJoin)}
        WHERE items_fts MATCH ${fts} AND ${conditions}
      `
    ])
  return { ids: rows.map((row) => row.id), total: total[0]?.n ?? 0 }
})

/** A page of a list or search, in the order `orderedIds` describes. */
export const searchItems = Effect.fnUntraced(function*(userId: string, input: SearchInput, semantic?: QueryVector) {
  const sql = yield* SqlClient.SqlClient
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200)
  const offset = Math.max(input.offset ?? 0, 0)
  const { ids, total } = yield* orderedIds(userId, input, semantic, offset, limit)
  const rows = ids.length === 0 ? [] : yield* sql`
    SELECT ${sql.literal(itemColumnsSql)} FROM items i ${sql.literal(itemJoinsSql)}
    WHERE i.user_id = ${userId} AND ${inList(sql, "i.id", ids)}
  `.pipe(Effect.flatMap(decodeItemRows))
  const position = new Map(ids.map((id, index) => [id, index]))
  const items = yield* hydrateItems([...rows].sort((a, b) => position.get(a.id)! - position.get(b.id)!))
  return {
    items,
    total,
    nextOffset: offset + ids.length < total ? offset + ids.length : null
  } satisfies ItemPage
})

/** The ids of everything a search matches, in its order, up to `max`. */
export const searchIds = (userId: string, input: SearchInput, max: number, semantic?: QueryVector) =>
  orderedIds(userId, input, semantic, 0, max).pipe(Effect.map(({ ids }) => ids))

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

/** Which of these items a search matches by keywords and filters. Order isn't kept. */
export const matchingIds = Effect.fnUntraced(function*(userId: string, input: SearchInput, ids: ReadonlyArray<string>) {
  if (ids.length === 0) return [] as Array<string>
  const sql = yield* SqlClient.SqlClient
  const filters = parseSearch(input.query)
  const conditions = sql.and([...filterConditions(sql, userId, filters, input), inList(sql, "i.id", ids)])
  const fts = toFtsQuery(searchWords(filters, input))
  const rows = fts === ""
    ? yield* sql<{ id: string }>`SELECT i.id FROM items i WHERE ${conditions}`
    : yield* sql<{ id: string }>`SELECT i.id FROM ${sql.literal(matchJoin)} WHERE items_fts MATCH ${fts} AND ${conditions}`
  return rows.map((row) => row.id)
})
