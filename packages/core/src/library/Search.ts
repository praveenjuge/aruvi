import { Effect } from "effect"
import { SqlClient, type Statement } from "effect/sql"
import type { ItemPage, ItemSort } from "@aruvi/api/domain/Item"
import { type Matches, parseSearch, type SearchFilters } from "@aruvi/api/domain/SearchQuery"
import { nearestItems, TOO_FAR } from "../ai/Vectors.ts"
import { inList } from "../Database.ts"
import { decodeItemRows, hydrateItems, itemColumnsSql, itemJoinsSql } from "./Rows.ts"

export interface SearchInput {
  readonly query: string
  readonly folderId?: string | null | undefined
  readonly folderRoots?: ReadonlyArray<ReadonlyArray<string>> | undefined
  readonly notFolderRoots?: ReadonlyArray<ReadonlyArray<string>> | undefined
  /**
   * A smart folder's saved search. Its words and filters hold as well as the
   * query's, so a query narrows it and never widens it.
   */
  readonly scope?: string | undefined
  readonly state?: "active" | "archived" | "trashed" | undefined
  readonly sort?: ItemSort | undefined
  readonly offset?: number | undefined
  readonly limit?: number | undefined
}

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

export const searchWords = (filters: SearchFilters, input: SearchInput) =>
  input.scope === undefined ? filters.words : [...parseSearch(input.scope).words, ...filters.words]

export const filterConditions = (
  sql: SqlClient.SqlClient,
  filters: SearchFilters,
  input: SearchInput
): Array<Statement.Fragment> => {
  const scope = input.scope === undefined ? undefined : parseSearch(input.scope)
  const conditions: Array<Statement.Fragment> = []
  const scopeState = scope === undefined ? undefined : scope.state ?? "active"
  // Few items have a given tag, so it's quicker to start from those than from the newest items. The `+` keeps SQLite from doing that.
  const byTag = filters.tags.length > 0 || (scope?.tags.length ?? 0) > 0
  conditions.push(sql`${sql.literal(byTag ? "+i.state" : "i.state")} = ${scopeState ?? filters.state ?? input.state ?? "active"}`)
  if (scopeState !== undefined && filters.state !== undefined && scopeState !== filters.state) conditions.push(sql`0`)
  if (input.folderId !== undefined) {
    conditions.push(input.folderId === null ? sql`i.folder_id IS NULL` : sql`i.folder_id = ${input.folderId}`)
  }
  const tree = (roots: ReadonlyArray<string>) => sql`i.folder_id IN (
    WITH RECURSIVE tree(id) AS (
      SELECT id FROM folders WHERE ${inList(sql, "id", roots)}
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

const itemFilters = (sql: SqlClient.SqlClient, filters: SearchFilters): Array<Statement.Fragment> => [
  ...matchConditions(sql, filters),
  ...matchConditions(sql, filters.not).map((condition) => sql`NOT ${condition}`),
  ...(filters.before === undefined ? [] : [sql`i.saved_at < ${filters.before}`]),
  ...(filters.after === undefined ? [] : [sql`i.saved_at >= ${filters.after}`])
]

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
  for (const tag of filters.tags) {
    // The tag and the ones inside it, `design/web`: `0` is the character after `/`.
    conditions.push(sql`i.id IN (
      SELECT it.item_id FROM tags t CROSS JOIN item_tags it ON it.tag_id = t.id
      WHERE t.name = ${tag} OR (t.name > ${`${tag}/`} AND t.name < ${`${tag}0`})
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

export const keywordHits = Effect.fnUntraced(function*(
  filters: SearchFilters,
  input: SearchInput,
  limit: number
) {
  const sql = yield* SqlClient.SqlClient
  const fts = toFtsQuery(searchWords(filters, input))
  if (fts === "") return [] as Array<KeywordHit>
  const rows = yield* sql<{ id: string }>`
    SELECT i.id FROM ${sql.literal(matchJoin)}
    WHERE items_fts MATCH ${fts} AND ${sql.and(filterConditions(sql, filters, input))}
    ORDER BY bm25(items_fts, 10.0, 4.0, 4.0, 1.0, 6.0), i.saved_at DESC
    LIMIT ${limit}
  `
  return rows.map((row, rank) => ({ id: row.id, rank }))
})

export interface QueryVector {
  readonly model: string
  readonly vector: ReadonlyArray<number>
}

const hybridDepth = 200
/** Reciprocal rank fusion constant: higher flattens the difference between ranks. */
const rrfK = 60

const hybridIds = Effect.fnUntraced(function*(
  filters: ReturnType<typeof parseSearch>,
  input: SearchInput,
  semantic: QueryVector
) {
  const sql = yield* SqlClient.SqlClient
  const keyword = yield* keywordHits(filters, input, hybridDepth)
  const near = yield* nearestItems({
    model: semantic.model,
    vector: semantic.vector,
    conditions: sql.and(filterConditions(sql, filters, input)),
    maxDistance: TOO_FAR.search,
    limit: hybridDepth
  })
  const scores = new Map<string, number>()
  keyword.forEach((hit) => scores.set(hit.id, (scores.get(hit.id) ?? 0) + 1 / (rrfK + hit.rank + 1)))
  near.forEach((hit, rank) => scores.set(hit.id, (scores.get(hit.id) ?? 0) + 1 / (rrfK + rank + 1)))
  return [...scores].sort((a, b) => b[1] - a[1]).map(([id]) => id)
})

const orderSql: Record<ItemSort, string> = {
  newest: "i.saved_at DESC, i.seq DESC",
  oldest: "i.saved_at ASC, i.seq ASC",
  title: "i.title = '', i.title COLLATE NOCASE, i.saved_at DESC, i.seq DESC",
  site: "i.url_key IS NULL, i.url_key, i.saved_at DESC, i.seq DESC",
  updated: "i.updated_at DESC, i.seq DESC"
}

const orderedIds = Effect.fnUntraced(function*(
  input: SearchInput,
  semantic: QueryVector | undefined,
  offset: number,
  limit: number,
  knownTotal?: number
) {
  const sql = yield* SqlClient.SqlClient
  const filters = parseSearch(input.query)
  const conditions = sql.and(filterConditions(sql, filters, input))
  const fts = toFtsQuery(searchWords(filters, input))
  const order = input.sort === undefined ? undefined : sql.literal(orderSql[input.sort])

  if (fts !== "" && semantic !== undefined) {
    const ids = yield* hybridIds(filters, input, semantic)
    if (order === undefined || ids.length === 0) return { ids: ids.slice(offset, offset + limit), total: ids.length }
    const rows = yield* sql<{ id: string }>`
      SELECT i.id FROM items i WHERE ${inList(sql, "i.id", ids)}
      ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}
    `
    return { ids: rows.map((row) => row.id), total: ids.length }
  }

  const rows = fts === ""
    ? yield* sql<{ id: string }>`
      SELECT i.id FROM items i WHERE ${conditions}
      ORDER BY ${order ?? sql.literal(orderSql.newest)} LIMIT ${limit} OFFSET ${offset}
    `
    : yield* sql<{ id: string }>`
      SELECT i.id FROM ${sql.literal(matchJoin)}
      WHERE items_fts MATCH ${fts} AND ${conditions}
      ORDER BY ${order ?? sql.literal("bm25(items_fts, 10.0, 4.0, 4.0, 1.0, 6.0), i.saved_at DESC")}
      LIMIT ${limit} OFFSET ${offset}
    `
  const ids = rows.map((row) => row.id)
  // A page that isn't full is the last one, so it says how many there are. Counting reads every match.
  if (ids.length < limit && (ids.length > 0 || offset === 0)) return { ids, total: offset + ids.length }
  return { ids, total: knownTotal ?? (yield* countItems(input)) }
})

export const searchItems = Effect.fnUntraced(function*(input: SearchInput, semantic?: QueryVector, knownTotal?: number) {
  const sql = yield* SqlClient.SqlClient
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200)
  const offset = Math.max(input.offset ?? 0, 0)
  const { ids, total } = yield* orderedIds(input, semantic, offset, limit, knownTotal)
  const rows = ids.length === 0 ? [] : yield* sql`
    SELECT ${sql.literal(itemColumnsSql)} FROM items i ${sql.literal(itemJoinsSql)}
    WHERE ${inList(sql, "i.id", ids)}
  `.pipe(Effect.flatMap(decodeItemRows))
  const position = new Map(ids.map((id, index) => [id, index]))
  const items = yield* hydrateItems([...rows].sort((a, b) => position.get(a.id)! - position.get(b.id)!))
  return {
    items,
    total,
    nextOffset: offset + ids.length < total ? offset + ids.length : null
  } satisfies ItemPage
})

export const searchIds = (input: SearchInput, max: number, semantic?: QueryVector) =>
  orderedIds(input, semantic, 0, max).pipe(Effect.map(({ ids }) => ids))

export const countItems = Effect.fnUntraced(function*(input: SearchInput) {
  const sql = yield* SqlClient.SqlClient
  const filters = parseSearch(input.query)
  const conditions = sql.and(filterConditions(sql, filters, input))
  const fts = toFtsQuery(searchWords(filters, input))
  const [row] = fts === ""
    ? yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM items i WHERE ${conditions}`
    : yield* sql<{ n: number }>`
      SELECT COUNT(*) AS n FROM ${sql.literal(matchJoin)}
      WHERE items_fts MATCH ${fts} AND ${conditions}
    `
  return row?.n ?? 0
})

export const matchingIds = Effect.fnUntraced(function*(input: SearchInput, ids: ReadonlyArray<string>) {
  if (ids.length === 0) return [] as Array<string>
  const sql = yield* SqlClient.SqlClient
  const filters = parseSearch(input.query)
  const conditions = sql.and([...filterConditions(sql, filters, input), inList(sql, "i.id", ids)])
  const fts = toFtsQuery(searchWords(filters, input))
  const rows = fts === ""
    ? yield* sql<{ id: string }>`SELECT i.id FROM items i WHERE ${conditions}`
    : yield* sql<{ id: string }>`SELECT i.id FROM ${sql.literal(matchJoin)} WHERE items_fts MATCH ${fts} AND ${conditions}`
  return rows.map((row) => row.id)
})
