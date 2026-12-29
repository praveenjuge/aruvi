import { Effect, Schema, Semaphore } from "effect"
import { SqlClient, type Statement } from "effect/sql"
import { decodeRows, inList } from "../Database.ts"
import { EMBEDDING_MODEL } from "./WorkersAi.ts"

/**
 * Cosine distances past which an item is too far off: from a search, and from
 * another item. Each model spreads its vectors differently. Cloudflare's puts
 * everything close together: measured with 256 numbers on 520 texts and 100
 * searches, right answers are nearly all under 0.34 and unrelated texts around 0.45.
 */
export const tooFar = (model: string) => model === EMBEDDING_MODEL ? { search: 0.34, related: 0.3 } : { search: 0.75, related: 0.6 }

/** Stores a vector at unit length as float32 bytes, so cosine similarity is a dot product. */
const toBlob = (vector: ReadonlyArray<number>) => {
  const out = Float32Array.from(vector)
  let norm = 0
  for (const value of out) norm += value * value
  norm = Math.sqrt(norm)
  if (norm > 0) for (let i = 0; i < out.length; i++) out[i] = out[i]! / norm
  return new Uint8Array(out.buffer)
}

/** Reads stored bytes as floats, copying only when SQLite hands back an unaligned view. */
const fromBlob = (bytes: Uint8Array) =>
  bytes.byteOffset % 4 === 0
    ? new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 2)
    : new Float32Array(bytes.slice().buffer)

const decodeVectorRows = decodeRows(Schema.Struct({ id: Schema.Finite, item_id: Schema.String, embedding: Schema.Uint8Array }))

/** One person's vectors in memory. */
interface Kept {
  readonly model: string
  /** Each item's passages. A byte per number is a quarter of the size, and as good for finding what's near. */
  readonly items: Map<string, Array<Int8Array>>
  /** Items whose passages were replaced since they were read. */
  readonly changed: Set<string>
  bytes: number
}

/**
 * The most vectors kept in memory, in bytes. That's about 180,000 passages of
 * 256 numbers, within the 128 MB a Worker has. Past it, the oldest items are
 * found by their words only.
 */
const MAX_KEPT = 48 * 1024 * 1024
const PAGE = 1000

/**
 * Vectors by database and person, read on the first search by meaning.
 * Reading them for each one would use up Cloudflare's daily limit on rows read.
 */
const caches = new WeakMap<SqlClient.SqlClient, { readonly users: Map<string, Kept>; readonly reading: Semaphore.Semaphore }>()
const cacheOf = (sql: SqlClient.SqlClient) => {
  const cache = caches.get(sql) ?? { users: new Map<string, Kept>(), reading: Semaphore.makeUnsafe(1) }
  caches.set(sql, cache)
  return cache
}

/** A person's vectors, reading only what isn't in memory yet. */
const keptVectors = Effect.fnUntraced(function*(userId: string, model: string) {
  const sql = yield* SqlClient.SqlClient
  const { users, reading } = cacheOf(sql)
  const read = Effect.fnUntraced(function*(kept: Kept, which: Statement.Fragment) {
    let before = Number.MAX_SAFE_INTEGER
    while (kept.bytes < MAX_KEPT) {
      const rows = yield* sql`
        SELECT id, item_id, embedding FROM chunks
        WHERE user_id = ${userId} AND model = ${model} AND id < ${before} AND ${which}
        ORDER BY id DESC LIMIT ${PAGE}
      `.pipe(Effect.flatMap(decodeVectorRows))
      for (const row of rows) {
        const vector = Int8Array.from(fromBlob(row.embedding), (value) => Math.round(value * 127))
        const passages = kept.items.get(row.item_id)
        if (passages === undefined) kept.items.set(row.item_id, [vector])
        else passages.push(vector)
        kept.bytes += vector.byteLength
      }
      if (rows.length < PAGE) return
      before = rows.at(-1)!.id
    }
  })
  return yield* reading.withPermit(Effect.gen(function*() {
    let kept = users.get(userId)
    if (kept?.model !== model) {
      // Room for one large library, or several small ones.
      if ([...users.values()].reduce((sum, { bytes }) => sum + bytes, 0) > MAX_KEPT / 4) users.clear()
      kept = { model, items: new Map(), changed: new Set(), bytes: 0 }
      // Known before it's read, so a change made meanwhile is noted.
      users.set(userId, kept)
      yield* read(kept, sql`1`)
    }
    while (kept.changed.size > 0) {
      const changed = [...kept.changed].slice(0, PAGE)
      for (const id of changed) {
        kept.changed.delete(id)
        for (const vector of kept.items.get(id) ?? []) kept.bytes -= vector.byteLength
        kept.items.delete(id)
      }
      yield* read(kept, inList(sql, "item_id", changed))
    }
    return kept.items
  }).pipe(Effect.onError(() => Effect.sync(() => users.delete(userId)))))
})

/** Replaces an item's passage vectors. */
export const replaceChunks = Effect.fnUntraced(function*(input: {
  readonly userId: string
  readonly itemId: string
  readonly model: string
  readonly vectors: ReadonlyArray<ReadonlyArray<number>>
}) {
  const sql = yield* SqlClient.SqlClient
  cacheOf(sql).users.get(input.userId)?.changed.add(input.itemId)
  yield* sql`DELETE FROM chunks WHERE item_id = ${input.itemId}`
  for (const vector of input.vectors) {
    yield* sql`
      INSERT INTO chunks (item_id, user_id, model, embedding)
      VALUES (${input.itemId}, ${input.userId}, ${input.model}, ${toBlob(vector)})
    `
  }
})

const decodeItemVectorRows = decodeRows(Schema.Struct({ model: Schema.String, embedding: Schema.Uint8Array }))

/**
 * One vector for a whole item: the mean of its passage vectors, so items
 * nearest it share its subject overall. Nothing when it has no embeddings.
 */
export const itemVector = Effect.fnUntraced(function*(userId: string, itemId: string) {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql`
    SELECT model, embedding FROM chunks WHERE user_id = ${userId} AND item_id = ${itemId} ORDER BY id
  `.pipe(Effect.flatMap(decodeItemVectorRows))
  const model = rows[0]?.model
  if (model === undefined) return undefined
  let mean: Array<number> | undefined
  for (const row of rows) {
    if (row.model !== model) continue
    const vector = fromBlob(row.embedding)
    mean ??= Array.from({ length: vector.length }, () => 0)
    if (vector.length !== mean.length) continue
    for (let i = 0; i < vector.length; i++) mean[i] = mean[i]! + vector[i]!
  }
  return mean === undefined ? undefined : { model, vector: mean }
})

/**
 * The items nearest a query vector, best first, with each item scored by its
 * closest passage. Compares against every passage in memory, which a personal
 * library keeps to tens of milliseconds.
 */
export const nearestItems = Effect.fnUntraced(function*(input: {
  readonly userId: string
  readonly model: string
  readonly vector: ReadonlyArray<number>
  /** Conditions on the item, written against the alias `i`. */
  readonly conditions: Statement.Fragment
  /** Cosine distance past which an item is too far off to count. */
  readonly maxDistance: number
  readonly limit: number
}) {
  const sql = yield* SqlClient.SqlClient
  const query = fromBlob(toBlob(input.vector))
  const near: Array<{ readonly id: string; readonly distance: number }> = []
  for (const [id, passages] of yield* keptVectors(input.userId, input.model)) {
    let best = -Infinity
    for (const passage of passages) {
      if (passage.length !== query.length) continue
      let similarity = 0
      for (let i = 0; i < passage.length; i++) similarity += passage[i]! * query[i]!
      if (similarity > best) best = similarity
    }
    const distance = 1 - best / 127
    if (distance <= input.maxDistance) near.push({ id, distance })
  }
  near.sort((a, b) => a.distance - b.distance)
  // Most searches have what they need after the first few hundred.
  const hits: typeof near = []
  for (let from = 0, size = 500; from < near.length && hits.length < input.limit; from += size, size *= 2) {
    const some = near.slice(from, from + size)
    const rows = yield* sql<{ id: string }>`
      SELECT i.id FROM items i WHERE i.user_id = ${input.userId} AND ${inList(sql, "i.id", some.map(({ id }) => id))} AND ${input.conditions}
    `
    const matching = new Set(rows.map(({ id }) => id))
    hits.push(...some.filter(({ id }) => matching.has(id)))
  }
  return hits.slice(0, input.limit)
})

/**
 * Splits text into passages of about `size` characters on paragraph and
 * sentence breaks, so each embedding covers one coherent part. Keeps the first
 * 16, which covers most saved pages and bounds the work a search does.
 */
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
