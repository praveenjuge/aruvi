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
  readonly owner: string
  readonly storage: DurableObjectStorage
  readonly files: R2Bucket
  readonly ai: AiBinding
  readonly checkIn: (report: Report) => Promise<Terms | null>
  readonly ringTabs: (message: string) => Promise<void>
}

const encodeEvents = Schema.encodeSync(Schema.fromJsonString(Schema.Array(LibraryEvent)))

export const startLibrary = async ({ owner, storage, files, ai, checkIn, ringTabs }: LibraryOptions) => {
  let terms = unknownTerms
  let agreedAt = 0
  const home = await openHome({
    storage,
    files,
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
      Layer.succeed(WorkersAi, makeWorkersAi(ai, () => terms)),
      Layer.succeed(FetchHttpClient.Fetch, allowance.fetch)
    ))
  ))
  const run = Effect.runPromiseWith(services)
  void run(Context.get(services, LibraryEvents).all.pipe(
    Stream.groupedWithin(500, "1 second"),
    Stream.runForEach((changes) => Effect.ignore(Effect.tryPromise(() => ringTabs(encodeEvents(changes)))))
  ))
  const report = async () =>
    checkIn(await run(makeReport({ day: meter.today(), rows: meter.rowsWritten(), databaseBytes: home.storage.sql.databaseSize })))
  /** After a change, makes sure its jobs and reminders happen even if this object is put to sleep first. */
  const finishLater = async () => {
    await wakeBy(await run(nextWork))
    await meter.save()
  }
  await wakeBy(await run(nextWork))
  return {
    siteAt: (origin: string): Site =>
      HttpRouter.toWebHandler(
        LibraryRoutes.pipe(Layer.provideMerge(Address.layerOf(origin)), Layer.provideMerge(Layer.succeedContext(services))),
        { disableLogger: true, middleware: Effect.tapCause(logBreak) }
      ),
    /** Each request and each alarm can make a new round of requests to other sites. */
    newTurn: allowance.refill,
    agree: async (latest: Terms, at: number) => {
      if (at < agreedAt) return
      const isFirst = agreedAt === 0
      terms = latest
      agreedAt = at
      // Until now it couldn't know how much it may write today, so what's waiting was put off until tomorrow.
      if (isFirst) await wakeBy(await run(nextWork))
    },
    rowsRead: meter.rowsRead,
    finishLater,
    work: async () => {
      const latest = await report()
      if (latest === null) return
      terms = latest
      agreedAt = Date.now()
      await wakeBy(await run(workShift(allowance.isSpent)))
      await meter.save()
      await report()
    },
    note: async (note: SecurityNote) => {
      await run(recordSecurityNote(note))
      await finishLater()
    },
    catchUp: async () => {
      terms = await report() ?? terms
      agreedAt = Date.now()
      await run(Effect.flatMap(Jobs, (jobs) => jobs.backfill))
      await finishLater()
    }
  }
}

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
