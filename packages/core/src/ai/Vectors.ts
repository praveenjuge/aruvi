import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/** One vec0 table per vector length, since sqlite-vec needs a fixed size. */
export const vectorTable = (dimensions: number) => {
  if (!Number.isInteger(dimensions) || dimensions < 1 || dimensions > 8192) throw new Error(`Invalid dimensions ${dimensions}`)
  return `chunk_vectors_${dimensions}`
}

const toBlob = (vector: ReadonlyArray<number>) => new Uint8Array(new Float32Array(vector).buffer)

export const ensureVectorTable = Effect.fnUntraced(function*(dimensions: number) {
  const sql = yield* SqlClient.SqlClient
  const table = vectorTable(dimensions)
  yield* sql.unsafe(
    `CREATE VIRTUAL TABLE IF NOT EXISTS ${table} USING vec0(
      chunk_id INTEGER PRIMARY KEY,
      user_id TEXT PARTITION KEY,
      embedding FLOAT[${dimensions}] distance_metric=cosine
    )`
  )
  return table
})

const vectorTables = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql<{ name: string }>`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name GLOB 'chunk_vectors_[0-9]*'
  `
  return rows.map((row) => row.name).filter((name) => /^chunk_vectors_\d+$/.test(name))
})

/** Removes vectors whose chunks belong to these items, then the chunks. */
export const deleteChunks = Effect.fnUntraced(function*(itemIds: ReadonlyArray<string>) {
  if (itemIds.length === 0) return
  const sql = yield* SqlClient.SqlClient
  for (const table of yield* vectorTables) {
    yield* sql.unsafe(`DELETE FROM ${table} WHERE chunk_id IN (SELECT id FROM chunks WHERE item_id IN (${itemIds.map(() => "?").join(",")}))`, itemIds)
  }
  yield* sql`DELETE FROM chunks WHERE ${sql.in("item_id", itemIds)}`
})

/** Removes every vector and passage of a library. */
export const deleteUserChunks = Effect.fnUntraced(function*(userId: string) {
  const sql = yield* SqlClient.SqlClient
  for (const table of yield* vectorTables) {
    yield* sql.unsafe(`DELETE FROM ${table} WHERE chunk_id IN (SELECT id FROM chunks WHERE user_id = ?)`, [userId])
  }
  yield* sql`DELETE FROM chunks WHERE user_id = ${userId}`
})

/** Replaces an item's passages and their vectors. */
export const replaceChunks = Effect.fnUntraced(function*(input: {
  readonly userId: string
  readonly itemId: string
  readonly model: string
  readonly dimensions: number
  readonly passages: ReadonlyArray<string>
  readonly vectors: ReadonlyArray<ReadonlyArray<number>>
}) {
  const sql = yield* SqlClient.SqlClient
  const table = yield* ensureVectorTable(input.dimensions)
  yield* deleteChunks([input.itemId])
  for (const [idx, text] of input.passages.entries()) {
    const vector = input.vectors[idx]
    if (vector === undefined || vector.length !== input.dimensions) continue
    const [row] = yield* sql<{ id: number }>`
      INSERT INTO chunks (item_id, user_id, idx, text, model, dimensions)
      VALUES (${input.itemId}, ${input.userId}, ${idx}, ${text}, ${input.model}, ${input.dimensions})
      RETURNING id
    `
    yield* sql.unsafe(`INSERT INTO ${table} (chunk_id, user_id, embedding) VALUES (?, ?, ?)`, [row!.id, input.userId, toBlob(vector)])
  }
})

/** The items nearest a query vector, best first, one entry per item. */
export const nearestItems = Effect.fnUntraced(function*(userId: string, model: string, vector: ReadonlyArray<number>, limit: number) {
  const sql = yield* SqlClient.SqlClient
  const table = vectorTable(vector.length)
  if (!(yield* vectorTables).includes(table)) return [] as Array<{ id: string; distance: number }>
  const rows = yield* sql.unsafe<{ item_id: string; distance: number }>(
    `SELECT c.item_id, v.distance FROM ${table} v JOIN chunks c ON c.id = v.chunk_id
     WHERE v.embedding MATCH ? AND v.k = ? AND v.user_id = ? AND c.model = ?
     ORDER BY v.distance`,
    [toBlob(vector), Math.min(limit * 4, 400), userId, model]
  )
  const seen = new Map<string, number>()
  for (const row of rows) if (!seen.has(row.item_id)) seen.set(row.item_id, row.distance)
  return [...seen].slice(0, limit).map(([id, distance]) => ({ id, distance }))
})

/**
 * Splits text into passages of about `size` characters on paragraph and
 * sentence breaks, so each embedding covers one coherent part.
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
  return passages.slice(0, 64)
}
