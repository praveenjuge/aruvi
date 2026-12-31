import { Effect, Semaphore } from "effect"
import { SqlClient, type Statement } from "effect/sql"
import { inList } from "../Database.ts"
import { packVectors } from "./VectorBytes.ts"

/**
 * Cosine distances past which an item is too far off: from a search, and from
 * another item. Each model spreads its vectors differently, and ours puts
 * everything close together: measured with 256 numbers on 520 texts and 100
 * searches, right answers are nearly all under 0.34 and unrelated texts around 0.45.
 */
export const TOO_FAR = { search: 0.34, related: 0.3 }

interface Kept {
  readonly model: string
  readonly dimensions: number
  /** Each item's passages, one after the other, by the item's seq. */
  readonly items: Map<number, Int8Array>
  readonly changed: Set<number>
  bytes: number
}

/**
 * The most vectors kept in memory, in bytes. That's about 180,000 passages of
 * 256 numbers, within the 128 MB a Worker has. Past it, the oldest items are
 * found by their words only.
 */
const MAX_KEPT = 48 * 1024 * 1024
const PAGE = 1000

const toVectors = (bytes: Uint8Array) => new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)

/**
 * Each library's vectors, read on the first search by meaning.
 * Reading them for each one would use up Cloudflare's daily limit on rows read.
 */
const caches = new WeakMap<SqlClient.SqlClient, { kept: Kept | undefined; readonly reading: Semaphore.Semaphore }>()
const cacheOf = (sql: SqlClient.SqlClient) => {
  const cache = caches.get(sql) ?? { kept: undefined, reading: Semaphore.makeUnsafe(1) }
  caches.set(sql, cache)
  return cache
}

const keptVectors = Effect.fnUntraced(function*(model: string, dimensions: number) {
  const sql = yield* SqlClient.SqlClient
  const cache = cacheOf(sql)
  const read = Effect.fnUntraced(function*(kept: Kept, which: Statement.Fragment) {
    let before = Number.MAX_SAFE_INTEGER
    while (kept.bytes < MAX_KEPT) {
      const rows = yield* sql<{ seq: number; vectors: Uint8Array }>`
        SELECT seq, vectors FROM item_vectors
        WHERE model = ${model} AND LENGTH(vectors) = passages * ${dimensions} AND seq < ${before} AND ${which}
        ORDER BY seq DESC LIMIT ${PAGE}
      `
      for (const { seq, vectors } of rows) {
        kept.items.set(seq, toVectors(vectors))
        kept.bytes += vectors.byteLength
      }
      if (rows.length < PAGE) return
      before = rows.at(-1)!.seq
    }
  })
  return yield* cache.reading.withPermit(Effect.gen(function*() {
    let kept = cache.kept
    if (kept?.model !== model || kept.dimensions !== dimensions) {
      kept = { model, dimensions, items: new Map(), changed: new Set(), bytes: 0 }
      // Known before it's read, so a change made meanwhile is noted.
      cache.kept = kept
      yield* read(kept, sql`1`)
    }
    while (kept.changed.size > 0) {
      const changed = [...kept.changed].slice(0, PAGE)
      for (const seq of changed) {
        kept.changed.delete(seq)
        kept.bytes -= kept.items.get(seq)?.byteLength ?? 0
        kept.items.delete(seq)
      }
      yield* read(kept, inList(sql, "seq", changed))
    }
    return kept.items
  }).pipe(Effect.onError(() => Effect.sync(() => {
    cache.kept = undefined
  }))))
})

export const replaceVectors = Effect.fnUntraced(function*(input: {
  readonly itemId: string
  readonly model: string
  readonly vectors: ReadonlyArray<ReadonlyArray<number>>
}) {
  const sql = yield* SqlClient.SqlClient
  const [item] = yield* sql<{ seq: number }>`SELECT seq FROM items WHERE id = ${input.itemId}`
  if (item === undefined) return
  cacheOf(sql).kept?.changed.add(item.seq)
  yield* sql`
    INSERT OR REPLACE INTO item_vectors (seq, model, passages, vectors)
    VALUES (${item.seq}, ${input.model}, ${input.vectors.length}, ${packVectors(input.vectors)})
  `
})

export const itemVector = Effect.fnUntraced(function*(itemId: string) {
  const sql = yield* SqlClient.SqlClient
  const [row] = yield* sql<{ model: string; passages: number; vectors: Uint8Array }>`SELECT model, passages, vectors FROM item_vectors WHERE seq = (SELECT seq FROM items WHERE id = ${itemId})`
  if (row === undefined) return undefined
  const numbers = toVectors(row.vectors)
  const dimensions = numbers.length / row.passages
  const sum = Array.from({ length: dimensions }, () => 0)
  for (let i = 0; i < numbers.length; i++) sum[i % dimensions] = sum[i % dimensions]! + numbers[i]!
  return { model: row.model, vector: sum }
})

export const nearestItems = Effect.fnUntraced(function*(input: {
  readonly model: string
  readonly vector: ReadonlyArray<number>
  readonly conditions: Statement.Fragment
  readonly maxDistance: number
  readonly limit: number
}) {
  const sql = yield* SqlClient.SqlClient
  const query = toVectors(packVectors([input.vector]))
  const near: Array<{ readonly seq: number; readonly distance: number }> = []
  for (const [seq, passages] of yield* keptVectors(input.model, query.length)) {
    let best = -Infinity
    for (let from = 0; from < passages.length; from += query.length) {
      let similarity = 0
      for (let i = 0; i < query.length; i++) similarity += passages[from + i]! * query[i]!
      if (similarity > best) best = similarity
    }
    const distance = 1 - best / (127 * 127)
    if (distance <= input.maxDistance) near.push({ seq, distance })
  }
  near.sort((a, b) => a.distance - b.distance)
  const hits: Array<{ readonly id: string; readonly distance: number }> = []
  for (let from = 0, size = 500; from < near.length && hits.length < input.limit; from += size, size *= 2) {
    const some = near.slice(from, from + size)
    // Starts from these few, never from every item in the library. A deleted item's seq can go to a new one, which has no vectors yet.
    const rows = yield* sql<{ id: string; seq: number }>`
      SELECT i.id, i.seq FROM json_each(${JSON.stringify(some.map(({ seq }) => seq))}) near
      CROSS JOIN item_vectors v ON v.seq = near.value CROSS JOIN items i ON i.seq = v.seq
      WHERE ${input.conditions}
    `
    const idOf = new Map(rows.map(({ id, seq }) => [seq, id]))
    hits.push(...some.flatMap(({ seq, distance }) => idOf.has(seq) ? [{ id: idOf.get(seq)!, distance }] : []))
  }
  return hits.slice(0, input.limit)
})

export const chunkText = (text: string, size = 1200) => {
  const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter((p) => p !== "")
  const passages: Array<string> = []
  let current = ""
  const push = () => {
    if (current.trim() !== "") passages.push(current.trim())
    current = ""
  }
  for (const paragraph of paragraphs) {
    if (paragraph.length > size) {
      push()
      const sentences = paragraph.split(/(?<=[.!?])\s+/)
      for (const sentence of sentences) {
        if (current.length + sentence.length > size) push()
        current += (current === "" ? "" : " ") + sentence.slice(0, size * 2)
      }
      push()
      continue
    }
    if (current.length + paragraph.length > size) push()
    current += (current === "" ? "" : "\n\n") + paragraph
  }
  push()
  return passages.slice(0, 16)
}
