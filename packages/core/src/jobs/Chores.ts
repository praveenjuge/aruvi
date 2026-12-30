import { Clock, Context, Duration, Effect, Layer, Semaphore } from "effect"
import { SqlClient } from "effect/sql"
import { SafeFetch } from "../extract/SafeFetch.ts"
import { Feeds } from "../feeds/Feeds.ts"
import { Files } from "../files/Files.ts"
import { Importer } from "../import/Import.ts"
import { Library } from "../library/Library.ts"
import { forgetOldHistory } from "../library/History.ts"
import { checkLinks, nextLinkCheck } from "../library/LinkHealth.ts"
import { Backups } from "../ops/Backups.ts"
import { Owner } from "../Owner.ts"
import { WriteQuota } from "../WriteQuota.ts"

/**
 * The work that comes round on its own rather than from a queue. Each chore
 * looks in the database for what's due, so running one early, twice or after
 * a long sleep is safe.
 */
export class Chores extends Context.Service<Chores, {
  /** Runs the chores whose time has come, one after another. A second caller waits, then finds nothing left to do. */
  readonly runDue: Effect.Effect<void>
  /** When something next needs doing, or `Infinity`, so a library nobody uses can sleep for good. */
  readonly nextDue: Effect.Effect<number>
}>()("aruvi/Chores") {
  static readonly layer = Layer.effect(
    Chores,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const library = yield* Library
      const files = yield* Files
      const feeds = yield* Feeds
      const importer = yield* Importer
      const quota = yield* WriteQuota
      const backups = yield* Backups
      const owner = yield* Owner
      const services = yield* Effect.context<SqlClient.SqlClient | SafeFetch | Library>()

      /** A kind of work, when it's next due (or nothing while it isn't), and the least time between two rounds of it. */
      const chore = <E, R>(name: string, options: { readonly every: Duration.Input; readonly due: Effect.Effect<number | null> }, run: Effect.Effect<unknown, E, R>) => ({
        every: Duration.toMillis(options.every),
        due: options.due,
        ranAt: Number.NEGATIVE_INFINITY,
        run: run.pipe(Effect.catchCause((cause) => Effect.logWarning(`${name} failed, and will be tried again.`, cause)))
      })
      const logCount = (message: (count: number) => string) => (count: number) => count > 0 ? Effect.logInfo(message(count)) : Effect.void
      const first = (rows: ReadonlyArray<{ readonly due: number | null }>) => rows[0]?.due ?? null

      const chores = [
        chore("Bringing back reminded items", {
          every: "1 second",
          due: sql<{ due: number | null }>`SELECT MIN(remind_at) AS due FROM items WHERE remind_at IS NOT NULL AND state != 'trashed'`.pipe(Effect.map(first), Effect.orDie)
        }, library.resurfaceDue),
        // An import too large for one day carries on once there's room to write again.
        chore("Carrying on with an import", {
          every: "1 minute",
          due: Effect.map(importer.rowsWaiting, (rows) => rows === null ? null : quota.left() >= rows ? 0 : quota.resetsAt())
        }, importer.continueImports),
        // Each feed is checked about once an hour. That writes, so it leaves off once today's writing is used up.
        chore("Checking feeds", {
          every: "15 minutes",
          due: Effect.map(feeds.nextDue, (due) => due === null || quota.left() > 0 ? due : Math.max(due, quota.resetsAt()))
        }, feeds.checkDue.pipe(Effect.tap(logCount((n) => `Saved ${n} links from feeds`)))),
        // Links are checked a month apart, a few at a time with a pause, so no site sees a burst.
        chore("Checking links", { every: "30 minutes", due: Effect.provideContext(nextLinkCheck, services) }, checkLinks({ pause: Effect.sleep("1 second") }).pipe(
          Effect.tap(({ broken }) => logCount((n) => `Found ${n} broken links`)(broken))
        )),
        chore("Emptying old trash", { every: "1 hour", due: library.nextTrashExpiry }, library.purgeExpiredTrash.pipe(
          Effect.tap(logCount((n) => `Removed ${n} items from the trash after 30 days`))
        )),
        chore("Removing deleted files", {
          every: "10 minutes",
          due: sql<{ due: number | null }>`SELECT 0 AS due FROM files WHERE item_id IS NULL AND cover_of IS NULL LIMIT 1`.pipe(Effect.map(first), Effect.orDie)
        }, files.purgeOrphans),
        // What's let go of is in that day's copy, so it follows one.
        chore("The daily backup", { every: "1 hour", due: Effect.sync(backups.due) }, Effect.tryPromise(backups.make).pipe(
          Effect.andThen(forgetOldHistory),
          Effect.andThen(files.sweepStrays(owner.userId)),
          Effect.tap(logCount((n) => `Removed ${n} files that nothing in the library knew`))
        ))
      ]

      const oneAtATime = Semaphore.makeUnsafe(1)
      const dueAt = Effect.fnUntraced(function*(chore: (typeof chores)[number]) {
        const due = yield* chore.due
        return due === null ? Number.POSITIVE_INFINITY : Math.max(due, chore.ranAt + chore.every)
      })
      const runDue = Effect.gen(function*() {
        for (const chore of chores) {
          const now = yield* Clock.currentTimeMillis
          if ((yield* dueAt(chore)) > now) continue
          yield* chore.run
          // Only once it's done, so one that was cut short comes round again in the next turn.
          chore.ranAt = now
        }
      }).pipe(Semaphore.withPermits(oneAtATime, 1), Effect.provideContext(services))

      const nextDue = Effect.map(Effect.forEach(chores, dueAt), (times) => Math.min(...times))

      return Chores.of({ runDue, nextDue })
    })
  )
}
