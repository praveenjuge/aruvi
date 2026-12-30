import { Address } from "@aruvi/core/Address"
import { type AiBinding, makeWorkersAi, WorkersAi } from "@aruvi/core/ai/WorkersAi"
import { recordSecurityNote, type SecurityNote } from "@aruvi/core/account/SecurityLog"
import { LibraryEvent } from "@aruvi/api/domain/Item"
import { Jobs } from "@aruvi/core/jobs/Jobs"
import { nextWork, workShift } from "@aruvi/core/jobs/Shift"
import { LibraryEvents } from "@aruvi/core/library/Events"
import { makeReport } from "@aruvi/core/ops/Report"
import { Owner } from "@aruvi/core/Owner"
import { makeAllowance } from "@aruvi/core/Platform"
import { LibraryTerms, type Report, rowsLeft, type Terms, unknownTerms } from "@aruvi/core/Terms"
import { Context, Effect, Layer, Schema, Stream } from "effect"
import { FetchHttpClient, HttpRouter } from "effect/http"
import { libraryBackups } from "./Backup.ts"
import { logBreak, openHome, type Site, startServices } from "./Home.ts"
import { LibraryRoutes, LibraryServices } from "./server/LibraryApp.ts"

export interface LibraryOptions {
  /** Whose library this is. */
  readonly owner: string
  readonly storage: DurableObjectStorage
  readonly files: R2Bucket
  readonly ai: AiBinding
  /** Reports to the accounts, and hears what the library may do. Nothing when its owner's account is gone. */
  readonly checkIn: (report: Report) => Promise<Terms | null>
  /** Tells the owner's open tabs about changes. */
  readonly ringTabs: (message: string) => Promise<void>
}

/** Turns changes into the message an open tab gets: a JSON list, so a burst of changes is one message. */
const encodeEvents = Schema.encodeSync(Schema.fromJsonString(Schema.Array(LibraryEvent)))

/** Opens one person's library in a Durable Object's storage and an R2 bucket. */
export const startLibrary = async ({ owner, storage, files, ai, checkIn, ringTabs }: LibraryOptions) => {
  let terms = unknownTerms
  const home = await openHome({
    storage,
    files,
    setupPassword: "",
    backups: libraryBackups(owner),
    rowsLeft: (written, day) => rowsLeft(terms, written, day)
  })
  const { meter, wakeBy } = home
  const allowance = makeAllowance(() => void wakeBy(Date.now()), () => terms.paid)
  const services = await startServices(LibraryServices.pipe(
    Layer.provideMerge(Layer.mergeAll(
      home.platform,
      Layer.succeed(Owner, { userId: owner }),
      Layer.succeed(LibraryTerms, { current: () => terms }),
      Layer.succeed(WorkersAi, makeWorkersAi(ai, () => terms.aiPausedUntil)),
      Layer.succeed(FetchHttpClient.Fetch, allowance.fetch)
    ))
  ))
  const run = Effect.runPromiseWith(services)
  void run(Context.get(services, LibraryEvents).all.pipe(
    // A burst, such as an import's pages coming in, rings once a second.
    Stream.groupedWithin(500, "1 second"),
    // A missed ring only means a view that's refreshed later.
    Stream.runForEach((changes) => Effect.ignore(Effect.tryPromise(() => ringTabs(encodeEvents(changes.map(({ event }) => event))))))
  ))
  const report = async () =>
    checkIn(await run(makeReport({ day: meter.today(), rows: meter.rowsWritten(), databaseBytes: home.storage.sql.databaseSize })))
  /** After a change, makes sure its jobs and reminders happen even if this object is put to sleep first. */
  const finishLater = async () => {
    await wakeBy(await run(nextWork))
    await meter.save()
  }
  // One that came back from a backup has reminders and feeds waiting.
  await wakeBy(await run(nextWork))
  return {
    siteAt: (origin: string): Site =>
      HttpRouter.toWebHandler(
        LibraryRoutes.pipe(Layer.provideMerge(Address.layerOf(origin)), Layer.provideMerge(Layer.succeedContext(services))),
        { disableLogger: true, middleware: Effect.tapCause(logBreak) }
      ),
    /** Each request and each alarm can make a new round of requests to other sites. */
    newTurn: allowance.refill,
    agree: (latest: Terms) => void (terms = latest),
    finishLater,
    /** Works through the jobs for a while, then sets the alarm for the next time there's something to do, if ever. */
    work: async () => {
      const latest = await report()
      if (latest === null) return
      terms = latest
      // Something may have asked for an earlier one meanwhile.
      await wakeBy(await run(workShift(allowance.isSpent)))
      await meter.save()
      await report()
    },
    note: async (note: SecurityNote) => {
      await run(recordSecurityNote(owner, note))
      await finishLater()
    },
    catchUp: async () => {
      terms = await report() ?? terms
      await run(Effect.flatMap(Jobs, (jobs) => jobs.backfill(owner)))
      await finishLater()
    }
  }
}

/** Erases everything a person kept: their files, their backups and their database. */
export const eraseLibrary = async (owner: string, storage: DurableObjectStorage, files: R2Bucket) => {
  for (const prefix of [`${owner}/`, libraryBackups(owner)]) {
    while (true) {
      const { objects, truncated } = await files.list({ prefix })
      if (objects.length > 0) await files.delete(objects.map(({ key }) => key))
      if (!truncated) break
    }
  }
  await storage.deleteAlarm()
  await storage.deleteAll()
}
