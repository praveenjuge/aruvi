import { DateTime, Effect, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { unitsOf, WorkersAi } from "../ai/WorkersAi.ts"
import { decodeRows } from "../Database.ts"
import type { Report } from "../Terms.ts"

const decodeUsage = decodeRows(Schema.Struct({ day: Schema.String, kind: Schema.String, requests: Schema.Finite, tokens: Schema.Finite }))

/** What this library uses, for the accounts to add up. */
export const makeReport = Effect.fn("Report.make")(function*(counted: Pick<Report, "day" | "rows" | "databaseBytes">) {
  const sql = yield* SqlClient.SqlClient
  const now = yield* DateTime.now
  const today = DateTime.formatIsoDate(now)
  const usage = yield* sql`
    SELECT day, kind, requests, tokens FROM ai_usage WHERE day >= ${DateTime.formatIsoDate(DateTime.subtract(now, { days: 30 }))}
  `.pipe(Effect.flatMap(decodeUsage), Effect.orDie)
  const [row] = yield* sql<{ files: number; pending: number }>`
    SELECT (SELECT bytes FROM files_size) AS files,
      (SELECT COUNT(*) FROM effect_queue WHERE queue_name = 'ai' AND state = 'pending') AS pending
  `.pipe(Effect.orDie)
  return {
    ...counted,
    filesBytes: row!.files,
    ai: Array.from(Map.groupBy(usage, ({ kind }) => kind), ([kind, days]) => ({
      kind,
      requests: days.reduce((sum, { requests }) => sum + requests, 0),
      tokens: days.reduce((sum, { tokens }) => sum + tokens, 0)
    })),
    aiUnits: usage.filter(({ day }) => day === today).reduce((sum, used) => sum + unitsOf(used), 0),
    aiPending: row!.pending,
    aiPausedUntil: (yield* WorkersAi).pausedUntil() ?? null
  } satisfies Report
})
