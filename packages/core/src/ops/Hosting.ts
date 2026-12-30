import { Clock, Context, DateTime, Effect, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { BadRequest } from "@aruvi/api/Errors"
import type { Hosting as HostingStatus, RestoreTo } from "@aruvi/api/domain/Hosting"
import { decodeRows } from "../Database.ts"
import { WriteQuota } from "../WriteQuota.ts"
import type { CopySource } from "./UpdateWorkflow.ts"

/** Cloudflare keeps this much of the database's history. */
export const HISTORY = 30 * 86_400_000

/** What the Worker knows and does about the Cloudflare account Aruvi runs in. */
export class Hosting extends Context.Service<Hosting, {
  readonly databaseBytes: () => number
  readonly rowsWritten: () => number
  readonly isPaid: () => boolean
  readonly setPaid: (paid: boolean) => Promise<void>
  /** Where this copy's code is, when Cloudflare built it from GitHub. */
  readonly source: CopySource | null
  /** Makes today's copy of the database, unless there's one, and says whether it did. */
  readonly backUp: () => Promise<boolean>
  /** When the latest copy was made. */
  readonly backedUpAt: () => Promise<number | null>
  readonly updates: () => Promise<HostingStatus["restore"]["updates"]>
  readonly wentBackAt: () => Promise<number | null>
  /** Puts the whole database back to how it was, then starts Aruvi again. */
  readonly goBack: (to: RestoreTo) => Promise<void>
}>()("aruvi/Hosting") {}

const GB = 1_000_000_000
/**
 * What Cloudflare's free plan gives. A Durable Object holds 1 GB there, and the
 * library is one, though the account's total is 5 GB. A day's Workers AI is the
 * same on every plan: more costs money on the paid one, and waits on the free one.
 */
export const FREE_PLAN = { database: GB, files: 10 * GB, writesADay: 100_000, aiADay: 10_000 }
/** Cloudflare's price list in its AI unit, per token. Summaries are about nine parts reading to one part writing. */
const AI_PER_TOKEN = { chat: (0.9 * 9091 + 0.1 * 27273) / 1e6, embedding: 154 / 1e6 }

const decodeNumbers = decodeRows(Schema.Struct({ files: Schema.Finite, chat: Schema.Finite, embedding: Schema.Finite }))
const decodeFirst = decodeRows(Schema.Struct({ first: Schema.NullOr(Schema.Union([Schema.Finite, Schema.String])) }))

/** How far back Aruvi can go: as long as Cloudflare remembers, and never to before there was an account. */
const earliest = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const [row] = yield* sql`SELECT MIN(createdAt) AS first FROM user`.pipe(Effect.flatMap(decodeFirst), Effect.orDie)
  const now = yield* Clock.currentTimeMillis
  const first = row?.first == null ? now : DateTime.toEpochMillis(DateTime.makeUnsafe(row.first))
  // An hour less than Cloudflare keeps, so a choice doesn't run out while someone reads it.
  return Math.max(first + 60_000, now - HISTORY + 3_600_000)
})

/** What's used of the account's limits. */
export const hostingStatus = Effect.gen(function*() {
  const hosting = yield* Hosting
  const sql = yield* SqlClient.SqlClient
  const quota = yield* WriteQuota
  const today = DateTime.formatIsoDate(yield* DateTime.now)
  const [row] = yield* sql`
    SELECT (SELECT COALESCE(SUM(COALESCE(stored_size, size)), 0) FROM files) AS files,
      COALESCE(SUM(CASE WHEN kind != 'embedding' THEN tokens END), 0) AS chat,
      COALESCE(SUM(CASE WHEN kind = 'embedding' THEN tokens END), 0) AS embedding
    FROM ai_usage WHERE day = ${today}
  `.pipe(Effect.flatMap(decodeNumbers), Effect.orDie)
  const { files, chat, embedding } = row!
  const paid = hosting.isPaid()
  const from = yield* earliest
  return {
    paid,
    resetsAt: quota.resetsAt(),
    database: { used: hosting.databaseBytes(), limit: paid ? 10 * GB : FREE_PLAN.database },
    files: { used: files, limit: FREE_PLAN.files },
    writes: { used: hosting.rowsWritten(), limit: FREE_PLAN.writesADay },
    ai: { used: Math.round(chat * AI_PER_TOKEN.chat + embedding * AI_PER_TOKEN.embedding), limit: FREE_PLAN.aiADay },
    backedUpAt: yield* Effect.promise(hosting.backedUpAt),
    restore: {
      from,
      updates: (yield* Effect.promise(hosting.updates)).filter(({ at }) => at >= from),
      wentBackAt: yield* Effect.promise(hosting.wentBackAt)
    }
  } satisfies HostingStatus
})

export const setPaidPlan = (paid: boolean) =>
  Effect.flatMap(Hosting, (hosting) => Effect.promise(() => hosting.setPaid(paid)))

/** Takes every library, account and setting back to how it was. It can be undone the same way. */
export const goBack = Effect.fn("Hosting.goBack")(function*(to: RestoreTo) {
  const hosting = yield* Hosting
  if (to === "undo") {
    if ((yield* Effect.promise(hosting.wentBackAt)) === null) return yield* new BadRequest({ message: "There's nothing to undo." })
  } else {
    if (to >= (yield* Clock.currentTimeMillis)) return yield* new BadRequest({ message: "Choose a time in the past." })
    if (to < (yield* earliest)) return yield* new BadRequest({ message: "Aruvi can't go back that far. Cloudflare keeps 30 days, starting with your first account." })
  }
  yield* Effect.logWarning(to === "undo" ? "Undoing the last time Aruvi went back." : `Going back to ${DateTime.formatIso(DateTime.makeUnsafe(to))}.`)
  yield* Effect.promise(() => hosting.goBack(to))
})
