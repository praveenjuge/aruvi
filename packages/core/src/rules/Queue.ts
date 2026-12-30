import { Array as Arr, Effect } from "effect"
import type { SqlClient } from "effect/sql"
import type { Jobs } from "../jobs/Jobs.ts"

export const CHUNK = 500

export const queueRules = (sql: SqlClient.SqlClient, jobs: Jobs["Service"]) =>
(itemIds: ReadonlyArray<string>, key: string) =>
  itemIds.length === 0 ? Effect.void : sql<{ id: string }>`SELECT id FROM rules WHERE enabled = 1 LIMIT 1`.pipe(
    Effect.flatMap((rows) =>
      rows.length === 0 ? Effect.void : Effect.forEach(
        Arr.chunksOf(itemIds, CHUNK),
        (chunk, n) => jobs.rules({ itemIds: chunk }, n === 0 ? key : `${key}:${n}`),
        { discard: true }
      )
    ),
    Effect.catchCause((cause) => Effect.logWarning("Rules couldn't be queued", cause))
  )
