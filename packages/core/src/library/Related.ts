import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import { itemVector, nearestItems } from "../ai/Vectors.ts"
import { selectItems } from "./Rows.ts"

/** Cosine distance past which another item is too far off to call related. */
const maxDistance = 0.6

/**
 * Active items about the same thing as this one, closest first. Compares
 * embeddings when the item has them, and counts shared tags only when it has
 * none, so tags never bring back an item its meaning ruled out.
 */
export const relatedItems = Effect.fnUntraced(function*(userId: string, itemId: string, limit: number) {
  const sql = yield* SqlClient.SqlClient
  const others = sql`i.state = 'active' AND i.id != ${itemId}`
  const own = yield* itemVector(userId, itemId)
  if (own !== undefined) {
    const near = yield* nearestItems({ userId, model: own.model, vector: own.vector, conditions: others, limit })
    return yield* selectItems(userId, near.filter((hit) => hit.distance <= maxDistance).map((hit) => hit.id))
  }
  const rows = yield* sql<{ id: string }>`
    SELECT i.id FROM item_tags mine
    JOIN item_tags theirs ON theirs.tag_id = mine.tag_id AND theirs.user_id = ${userId}
    JOIN items i ON i.id = theirs.item_id
    WHERE mine.user_id = ${userId} AND mine.item_id = ${itemId} AND i.user_id = ${userId} AND ${others}
    GROUP BY i.id ORDER BY COUNT(*) DESC, i.saved_at DESC LIMIT ${limit}
  `
  return yield* selectItems(userId, rows.map((row) => row.id))
})
