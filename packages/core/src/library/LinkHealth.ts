import { Clock, Effect, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { decodeRows } from "../Database.ts"
import { SafeFetch } from "../extract/SafeFetch.ts"
import { Library } from "./Library.ts"

const DAY = 24 * 60 * 60 * 1000
/** How long a link goes between checks. */
export const LINK_CHECK_DAYS = 30
/** Links checked in one round, one at a time. Two rounds an hour still reach 14,000 links a month. */
const PER_ROUND = 10
/** Checks in a row that find the page gone before the link counts as broken. */
const FAILURES_TO_BREAK = 2

const decodeDue = decodeRows(Schema.Struct({
  id: Schema.String,
  user_id: Schema.String,
  url: Schema.String,
  link_failures: Schema.Finite,
  broken_at: Schema.NullOr(Schema.Finite)
}))

/** When the next link is due a check, if there's one. */
export const nextLinkCheck = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const [row] = yield* sql<{ checked: number }>`
    SELECT c.link_checked_at AS checked FROM item_content c CROSS JOIN items i ON i.id = c.item_id
    WHERE i.type = 'link' AND i.url IS NOT NULL AND i.state != 'trashed' AND c.fetch_status != 'pending' AND c.link_checked_at IS NOT NULL
    ORDER BY c.link_checked_at LIMIT 1
  `.pipe(Effect.orDie)
  return row === undefined ? null : row.checked + LINK_CHECK_DAYS * DAY
})

/**
 * Checks whether saved links still work, oldest check first. A page that's
 * gone (a 404 or 410) twice in a row marks the link broken; one that answers
 * again clears it. Other errors, such as a site that's down for a while, don't
 * count either way. Safe to run twice: each check only moves its own counters.
 */
export const checkLinks = (options?: { readonly pause?: Effect.Effect<void> }) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const fetcher = yield* SafeFetch
    const library = yield* Library
    const now = yield* Clock.currentTimeMillis
    const due = yield* sql`
      SELECT i.id, i.user_id, i.url, c.link_failures, c.broken_at
      FROM item_content c CROSS JOIN items i ON i.id = c.item_id
      WHERE i.type = 'link' AND i.url IS NOT NULL AND i.state != 'trashed' AND c.fetch_status != 'pending'
        AND c.link_checked_at <= ${now - LINK_CHECK_DAYS * DAY}
      ORDER BY c.link_checked_at LIMIT ${PER_ROUND}
    `.pipe(Effect.flatMap(decodeDue), Effect.orDie)
    let broken = 0
    for (const link of due) {
      const outcome = yield* fetcher.get(link.url, { statusOnly: true }).pipe(Effect.timeout("30 seconds"), Effect.result)
      const checkedAt = yield* Clock.currentTimeMillis
      const gone = outcome._tag === "Failure" && outcome.failure._tag === "FetchFailed" && outcome.failure.gone === true
      if (outcome._tag === "Success") {
        yield* sql`UPDATE item_content SET link_checked_at = ${checkedAt}, link_failures = 0, broken_at = NULL
          WHERE item_id = ${link.id} AND user_id = ${link.user_id}`.pipe(Effect.orDie)
        if (link.broken_at !== null) yield* library.itemsChanged(link.user_id, [link.id])
      } else if (gone) {
        const failures = link.link_failures + 1
        const breaks = failures >= FAILURES_TO_BREAK && link.broken_at === null
        // A first miss is looked at again in a day, so one bad moment doesn't wait a month.
        const stamp = failures < FAILURES_TO_BREAK ? checkedAt - (LINK_CHECK_DAYS - 1) * DAY : checkedAt
        yield* sql`UPDATE item_content SET link_checked_at = ${stamp}, link_failures = ${failures},
          broken_at = ${breaks ? checkedAt : link.broken_at} WHERE item_id = ${link.id} AND user_id = ${link.user_id}`.pipe(Effect.orDie)
        if (breaks) {
          broken++
          yield* library.itemsChanged(link.user_id, [link.id])
        }
      } else {
        yield* sql`UPDATE item_content SET link_checked_at = ${checkedAt}
          WHERE item_id = ${link.id} AND user_id = ${link.user_id}`.pipe(Effect.orDie)
      }
      if (options?.pause !== undefined) yield* options.pause
    }
    return { checked: due.length, broken }
  })
