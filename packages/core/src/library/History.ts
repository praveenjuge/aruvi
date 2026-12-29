import { DateTime, Effect } from "effect"
import { SqlClient } from "effect/sql"

/** Long after anyone would undo something, its entry only takes up room. */
export const KEEP_HISTORY_DAYS = 365
const BATCH = 500

/**
 * Removes activity and AI use older than a year, for everyone. Entries are
 * numbered in the order they came, so it reads from the oldest and stops at the
 * first batch with a newer one.
 */
export const forgetOldHistory = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const from = DateTime.subtract(yield* DateTime.now, { days: KEEP_HISTORY_DAYS })
  yield* sql`DELETE FROM ai_usage WHERE day < ${DateTime.formatIsoDate(from)}`
  while (true) {
    const gone = yield* sql`
      DELETE FROM activity WHERE rowid IN (SELECT rowid FROM activity ORDER BY rowid LIMIT ${BATCH})
        AND created_at < ${DateTime.toEpochMillis(from)}
      RETURNING rowid
    `
    if (gone.length < BATCH) return
  }
})
