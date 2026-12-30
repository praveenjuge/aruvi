import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import { itemVector, nearestItems, TOO_FAR } from "../ai/Vectors.ts"
import { selectItems } from "./Rows.ts"

/**
 * Active items about the same thing as this one, closest first. Compares
 * embeddings when the item has them, and counts shared tags only when it has
 * none, so tags never bring back an item its meaning ruled out.
 */
export const relatedItems = Effect.fnUntraced(function*(itemId: string, limit: number) {
  const sql = yield* SqlClient.SqlClient
  const others = sql`i.state = 'active' AND i.id != ${itemId}`
  const own = yield* itemVector(itemId)
  if (own !== undefined) {
    const near = yield* nearestItems({ model: own.model, vector: own.vector, conditions: others, maxDistance: TOO_FAR.related, limit })
    return yield* selectItems(near.map((hit) => hit.id))
  }
  const rows = yield* sql<{ id: string }>`
    SELECT i.id FROM item_tags mine
    JOIN item_tags theirs ON theirs.tag_id = mine.tag_id
    JOIN items i ON i.id = theirs.item_id
    WHERE mine.item_id = ${itemId} AND ${others}
    GROUP BY i.id ORDER BY COUNT(*) DESC, i.saved_at DESC LIMIT ${limit}
  `
  return yield* selectItems(rows.map((row) => row.id))
})
