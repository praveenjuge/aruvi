import { Clock, Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { Hosting } from "../ops/Hosting.ts"
import { BACKGROUND_ROWS, LIBRARY_ROWS, type Report, type Terms } from "../Terms.ts"
import { InstanceSettings } from "./InstanceSettings.ts"

const DAY = 86_400_000

/**
 * What each library uses, as it last said. Everyone here shares one Cloudflare
 * account, so this is also where each library's part of the day is worked out.
 */
export class Usage extends Context.Service<Usage, {
  readonly report: (userId: string, report: Report) => Effect.Effect<void>
  /** What a library may do now. */
  readonly terms: (userId: string) => Effect.Effect<Terms>
  /** What each person's library takes, by their id. */
  readonly each: Effect.Effect<ReadonlyMap<string, { readonly filesBytes: number; readonly databaseBytes: number; readonly aiUnits: number }>>
  /** Every library's last report, added up. The day's writing and AI include people who left today. */
  readonly total: Effect.Effect<Report>
}>()("aruvi/Usage") {
  static readonly layer = Layer.effect(
    Usage,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const hosting = yield* Hosting
      const settings = yield* InstanceSettings
      const today = Effect.map(Clock.currentTimeMillis, (now) => Math.floor(now / DAY))

      const report = Effect.fn("Usage.report")(function*(userId: string, { day, rows, ...rest }: Report) {
        yield* sql`DELETE FROM library_usage WHERE day < ${yield* today} AND user_id NOT IN (SELECT id FROM user)`.pipe(Effect.orDie)
        // Nothing to keep for someone whose account just went.
        yield* sql`
          INSERT INTO library_usage (user_id, day, rows, ai_paused_until, data)
          SELECT id, ${day}, ${rows}, ${rest.aiPausedUntil}, ${JSON.stringify(rest)} FROM user WHERE id = ${userId}
          ON CONFLICT (user_id) DO UPDATE SET day = excluded.day, rows = excluded.rows, ai_paused_until = excluded.ai_paused_until, data = excluded.data
        `.pipe(Effect.orDie)
      })

      const terms = Effect.fn("Usage.terms")(function*(userId: string) {
        const { ai, aiJobs, aiLimit, filesLimit, paid } = yield* settings.get
        const now = yield* Clock.currentTimeMillis
        const day = yield* today
        const [row] = yield* sql<{ people: number; own: number; others: number; paused: number | null }>`
          SELECT (SELECT COUNT(*) FROM user) AS people,
            COALESCE(SUM(CASE WHEN user_id = ${userId} AND day = ${day} THEN rows END), 0) AS own,
            COALESCE(SUM(CASE WHEN user_id != ${userId} AND day = ${day} THEN rows END), 0) AS others,
            MAX(ai_paused_until) AS paused
          FROM library_usage
        `.pipe(Effect.orDie)
        const { others, own, paused, people } = row!
        const left = Math.max(0, BACKGROUND_ROWS - hosting.rowsWritten() - others - own)
        return {
          paid,
          ai: ai ? aiJobs : null,
          aiPausedUntil: paused !== null && paused > now ? paused : null,
          aiLimit,
          filesLimit,
          day,
          rowsUpTo: Math.min(own + left, people > 1 ? LIBRARY_ROWS : BACKGROUND_ROWS)
        } satisfies Terms
      })

      const each = Effect.gen(function*() {
        const day = yield* today
        const rows = yield* sql<{ user_id: string; day: number; data: string }>`SELECT user_id, day, data FROM library_usage`.pipe(Effect.orDie)
        return new Map(rows.map((row) => {
          const { aiUnits, databaseBytes, filesBytes } = JSON.parse(row.data) as Omit<Report, "day" | "rows">
          return [row.user_id, { filesBytes, databaseBytes, aiUnits: row.day === day ? aiUnits : 0 }]
        }))
      })

      const total = Effect.gen(function*() {
        const day = yield* today
        const now = yield* Clock.currentTimeMillis
        const rows = yield* sql<{ here: number; day: number; rows: number; data: string }>`
          SELECT user_id IN (SELECT id FROM user) AS here, day, rows, data FROM library_usage
        `.pipe(Effect.orDie)
        const ai = new Map<string, Report["ai"][number]>()
        const sum = { day, rows: 0, databaseBytes: 0, filesBytes: 0, aiUnits: 0, aiPending: 0, aiPausedUntil: 0 }
        for (const row of rows) {
          const data = JSON.parse(row.data) as Omit<Report, "day" | "rows">
          sum.aiPausedUntil = Math.max(sum.aiPausedUntil, data.aiPausedUntil ?? 0)
          if (row.day === day) {
            sum.rows += row.rows
            sum.aiUnits += data.aiUnits
          }
          if (row.here === 0) continue
          sum.databaseBytes += data.databaseBytes
          sum.filesBytes += data.filesBytes
          sum.aiPending += data.aiPending
          for (const { kind, requests, tokens } of data.ai) {
            const before = ai.get(kind)
            ai.set(kind, { kind, requests: requests + (before?.requests ?? 0), tokens: tokens + (before?.tokens ?? 0) })
          }
        }
        return {
          ...sum,
          aiPausedUntil: sum.aiPausedUntil > now ? sum.aiPausedUntil : null,
          ai: Array.from(ai.values()).sort((a, b) => a.kind < b.kind ? -1 : 1)
        }
      })

      return Usage.of({ report, terms, each, total })
    })
  )
}
