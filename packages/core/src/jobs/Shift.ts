import { Clock, Effect } from "effect"
import { SqlClient } from "effect/sql"
import { WorkersAi } from "../ai/WorkersAi.ts"
import { WriteQuota } from "../WriteQuota.ts"
import { Chores } from "./Chores.ts"

/** How long one shift works before it hands over to a new one. */
const SHIFT = 20_000
/** Between looks at the queue. The workers themselves are told of new jobs at once. */
const LOOK = "250 millis"

/** When the next job can run: in the past while jobs wait or are being worked on, and never with an empty queue. */
const nextJob = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  // The queue keeps its times as UTC text, to the millisecond.
  const [row] = yield* sql<{ ai: number | null; others: number | null }>`
    SELECT ROUND(unixepoch(MIN(CASE WHEN queue_name = 'ai' THEN visible_at END), 'subsec') * 1000) AS ai,
      ROUND(unixepoch(MIN(CASE WHEN queue_name != 'ai' THEN visible_at END), 'subsec') * 1000) AS others
    FROM effect_queue WHERE state = 'pending'
  `.pipe(Effect.orDie)
  const never = Number.POSITIVE_INFINITY
  const aiFrom = (yield* WorkersAi)?.pausedUntil() ?? 0
  const at = Math.min(row?.others ?? never, Math.max(row?.ai ?? never, aiFrom))
  const quota = yield* WriteQuota
  return quota.left() > 0 ? at : Math.max(at, quota.resetsAt())
})

/** When there's next something to do, with a job or a chore. */
export const nextWork = Effect.gen(function*() {
  const chores = yield* Chores
  return Math.max(yield* Clock.currentTimeMillis, Math.min(yield* nextJob, yield* chores.nextDue))
})

/**
 * One turn at the background work, for a runtime that sleeps between requests
 * and gives each turn a limited allowance. Runs the chores that are due and
 * stays while the workers empty the queue, until the shift is over or
 * `spent` says the allowance is. Answers when the next shift should start.
 */
export const workShift = (spent: () => boolean) =>
  Effect.gen(function*() {
    const chores = yield* Chores
    const started = yield* Clock.currentTimeMillis
    const over = Effect.map(Clock.currentTimeMillis, (now) => spent() || now - started >= SHIFT)
    const queueEmpties = Effect.gen(function*() {
      while (!(yield* over)) {
        const next = yield* nextJob
        if (next > (yield* Clock.currentTimeMillis)) return
        yield* Effect.sleep(LOOK)
      }
    })
    const choresDone = yield* chores.runDue.pipe(
      Effect.as(true),
      Effect.raceFirst(Effect.gen(function*() {
        while (!(yield* over)) yield* Effect.sleep(LOOK)
        return false
      }))
    )
    // Chores leave jobs behind, such as a feed's new links.
    yield* queueEmpties
    return choresDone ? yield* nextWork : yield* Clock.currentTimeMillis
  })
