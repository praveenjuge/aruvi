import { Effect } from "effect"
import type { SqlClient } from "effect/sql"
import type { Jobs } from "../jobs/Jobs.ts"

const CHUNK = 500

/**
 * Queues a check of these items against a person's rules. A person with no
 * rules switched on costs one indexed lookup. `key` names the check, so a
 * repeat collapses while it waits.
 */
export const queueRules = (sql: SqlClient.SqlClient, jobs: Jobs["Service"]) =>
(userId: string, itemIds: ReadonlyArray<string>, key: string) =>
  itemIds.length === 0 ? Effect.void : sql<{ id: string }>`SELECT id FROM rules WHERE user_id = ${userId} AND enabled = 1 LIMIT 1`.pipe(
    Effect.flatMap((rows) =>
      rows.length === 0 ? Effect.void : Effect.forEach(
        Array.from({ length: Math.ceil(itemIds.length / CHUNK) }, (_, n) => itemIds.slice(n * CHUNK, (n + 1) * CHUNK)),
        (chunk, n) => jobs.rules({ userId, itemIds: chunk }, n === 0 ? key : `${key}:${n}`),
        { discard: true }
      )
    ),
    Effect.catchCause((cause) => Effect.logWarning("Rules couldn't be queued", cause))
  )
