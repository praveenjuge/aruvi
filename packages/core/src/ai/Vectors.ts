import { Effect, Schema } from "effect"
import { SqlClient, type Statement } from "effect/sql"
import { decodeRows } from "../Database.ts"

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

const decodeVectorRows = decodeRows(Schema.Struct({ item_id: Schema.String, embedding: Schema.Uint8Array }))

/** Replaces an item's passage vectors. */
export const replaceChunks = Effect.fnUntraced(function*(input: {
  readonly userId: string
  readonly itemId: string
  readonly model: string
  readonly vectors: ReadonlyArray<ReadonlyArray<number>>
}) {
  const sql = yield* SqlClient.SqlClient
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
 * closest passage. Compares against every passage that passes `conditions`,
 * which a personal library keeps to tens of milliseconds.
 */
export const nearestItems = Effect.fnUntraced(function*(input: {
  readonly userId: string
  readonly model: string
  readonly vector: ReadonlyArray<number>
  /** Conditions on the item, written against the alias `i`. */
  readonly conditions: Statement.Fragment
  readonly limit: number
}) {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql`
    SELECT c.item_id, c.embedding FROM chunks c JOIN items i ON i.id = c.item_id
    WHERE c.user_id = ${input.userId} AND c.model = ${input.model} AND ${input.conditions}
  `.pipe(Effect.flatMap(decodeVectorRows))
  const query = fromBlob(toBlob(input.vector))
  const best = new Map<string, number>()
  for (const row of rows) {
    const vector = fromBlob(row.embedding)
    if (vector.length !== query.length) continue
    let similarity = 0
    for (let i = 0; i < vector.length; i++) similarity += vector[i]! * query[i]!
    if (similarity > (best.get(row.item_id) ?? -Infinity)) best.set(row.item_id, similarity)
  }
  return [...best]
    .map(([id, similarity]) => ({ id, distance: 1 - similarity }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, input.limit)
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
