import { Clock, Context, Duration, Effect, FileSystem, Layer, Path, Semaphore } from "effect"
import { SqlClient } from "effect/sql"
import { AppConfig } from "../AppConfig.ts"
import { SafeFetch } from "../extract/SafeFetch.ts"
import { Feeds } from "../feeds/Feeds.ts"
import { Files } from "../files/Files.ts"
import { InstanceSettings } from "../InstanceSettings.ts"
import { Library } from "../library/Library.ts"
import { checkLinks } from "../library/LinkHealth.ts"
import { backupDays, dailyBackup } from "../ops/Backups.ts"
import { checkForUpdate } from "../ops/Updates.ts"
import { canCopyDatabase } from "../Platform.ts"

/**
 * The work that comes round on its own rather than from a queue. Each chore
 * looks in the database for what's due, so running one early, twice or after
 * a long sleep is safe.
 */
export class Chores extends Context.Service<Chores, {
  /** Runs the chores whose time has come, one after another. A second caller waits, then finds nothing left to do. */
  readonly runDue: Effect.Effect<void>
  /** When something next needs doing, if Aruvi sleeps until then: a reminder, a feed, or the hourly round. */
  readonly nextDue: Effect.Effect<number>
}>()("aruvi/Chores") {
  static readonly layer = Layer.effect(
    Chores,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const library = yield* Library
      const files = yield* Files
      const feeds = yield* Feeds
      const services = yield* Effect.context<SqlClient.SqlClient | SafeFetch | Library | InstanceSettings | AppConfig | FileSystem.FileSystem | Path.Path>()
      const keepBackups = yield* backupDays

      const chore = <E, R>(name: string, every: Duration.Input, run: Effect.Effect<unknown, E, R>) => ({
        every: Duration.toMillis(every),
        ranAt: Number.NEGATIVE_INFINITY,
        run: run.pipe(Effect.catchCause((cause) => Effect.logWarning(`${name} failed, and will be tried again.`, cause)))
      })
      const logCount = (message: (count: number) => string) => (count: number) => count > 0 ? Effect.logInfo(message(count)) : Effect.void

      const chores = [
        // Reminders come due to the minute.
        chore("Bringing back reminded items", "1 minute", library.resurfaceDue),
        chore("Removing deleted files", "10 minutes", files.purgeOrphans),
        // Each feed is checked about once an hour; a quarter-hour round spreads them out.
        chore("Checking feeds", "15 minutes", feeds.checkDue.pipe(Effect.tap(logCount((n) => `Saved ${n} links from feeds`)))),
        // Links are checked a month apart, a few at a time with a pause, so no site sees a burst.
        chore("Checking links", "30 minutes", checkLinks({ pause: Effect.sleep("1 second") }).pipe(Effect.tap(({ broken }) => logCount((n) => `Found ${n} broken links`)(broken)))),
        chore("Emptying old trash", "1 hour", library.purgeExpiredTrash.pipe(Effect.tap(logCount((n) => `Removed ${n} items from the trash after 30 days`)))),
        // Only when the admin turned it on; it checks at most once a day.
        chore("Checking for a newer Aruvi", "6 hours", checkForUpdate()),
        ...(canCopyDatabase && keepBackups > 0
          ? [chore("The daily backup", "1 hour", dailyBackup(keepBackups).pipe(
            Effect.tap((file) => file === undefined ? Effect.void : Effect.logInfo(`Backed up the database to ${file}`))
          ))]
          : [])
      ]

      const oneAtATime = Semaphore.makeUnsafe(1)
      const runDue = Effect.gen(function*() {
        for (const chore of chores) {
          const now = yield* Clock.currentTimeMillis
          if (now - chore.ranAt < chore.every) continue
          chore.ranAt = now
          yield* chore.run
        }
      }).pipe(Semaphore.withPermits(oneAtATime, 1), Effect.provideContext(services))

      const nextDue = Effect.gen(function*() {
        const now = yield* Clock.currentTimeMillis
        const [row] = yield* sql<{ reminder: number | null; feeds: number }>`
          SELECT (SELECT MIN(remind_at) FROM items WHERE remind_at IS NOT NULL AND state != 'trashed') AS reminder,
            EXISTS (SELECT 1 FROM feeds) AS feeds
        `.pipe(Effect.orDie)
        const round = now + Duration.toMillis(row?.feeds === 1 ? "15 minutes" : "1 hour")
        return Math.min(round, Math.max(now, row?.reminder ?? round))
      })

      return Chores.of({ runDue, nextDue })
    })
  )
}
