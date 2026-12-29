import { AddressServices, CoreServices, ServerRoutes } from "@aruvi/cli/server/App"
import { encodeEvents, TabConnection } from "@aruvi/cli/server/http/EventsRoute"
import { Address } from "@aruvi/core/Address"
import { AppConfig } from "@aruvi/core/AppConfig"
import { type AiBinding, makeWorkersAi, WorkersAi } from "@aruvi/core/ai/WorkersAi"
import { nextWork, workShift } from "@aruvi/core/jobs/Shift"
import { LibraryEvents } from "@aruvi/core/library/Events"
import { DurableStorage, FilesBucket, HttpServicesLive, makeAllowance, meterWrites } from "@aruvi/core/platform/Cloudflare"
import { WriteQuota } from "@aruvi/core/WriteQuota"
import { Cause, Context, Effect, Layer, Logger, Redacted, Scope, Stream } from "effect"
import { FetchHttpClient, HttpRouter, HttpServerResponse } from "effect/http"
import { version } from "../../../package.json"
import { type Ring, TAB_OWNER } from "./Tabs.ts"

/** Aruvi as reached at one address. */
export interface Site {
  readonly handler: (request: Request) => Promise<Response>
  readonly dispose: () => Promise<void>
}

/** There's no disk, port or fixed address here. Files go to the one R2 bucket, which needs no settings either. */
const configWith = (setupPassword: string) => Layer.succeed(AppConfig, AppConfig.of({
  port: 0,
  dataDir: "",
  databasePath: "",
  filesDir: "",
  publicUrl: "",
  setupPassword: Redacted.make(setupPassword),
  s3: { bucket: "files", endpoint: undefined, region: undefined, accessKeyId: "", secretAccessKey: Redacted.make("") },
  version
}))

export interface LibraryOptions {
  readonly storage: DurableObjectStorage
  readonly files: R2Bucket
  /** What the owner chose while deploying, or nothing. */
  readonly setupPassword: string
  readonly ai: AiBinding
  /** Tells open tabs about changes. */
  readonly ringTabs: (rings: ReadonlyArray<Ring>) => Promise<void>
}

/** Opens the library in a Durable Object's storage and an R2 bucket, and starts its jobs. */
export const startLibrary = async ({ storage: unmetered, files, ai, setupPassword, ringTabs }: LibraryOptions) => {
  const { storage, quota, save: saveQuota } = await meterWrites(unmetered)
  /** Has the next shift start by `time`, unless one already will. */
  const wakeBy = async (time: number) => {
    const alarm = await storage.getAlarm()
    if (alarm === null || alarm > time) await storage.setAlarm(time)
  }
  const allowance = makeAllowance(() => void wakeBy(Date.now()))
  const platform = Layer.mergeAll(configWith(setupPassword), HttpServicesLive, Logger.layer([Logger.consoleJson])).pipe(
    Layer.provideMerge(Layer.mergeAll(
      Layer.succeed(DurableStorage, storage),
      Layer.succeed(WriteQuota, quota),
      Layer.succeed(WorkersAi, makeWorkersAi(ai)),
      Layer.succeed(FilesBucket, files),
      Layer.succeed(FetchHttpClient.Fetch, allowance.fetch)
    ))
  )
  // Never closed: Cloudflare stops the object without a word, and SQLite keeps what was written.
  const core = await Effect.runPromise(
    CoreServices.pipe(Layer.provideMerge(platform), Layer.buildWithScope(Scope.makeUnsafe()))
  )
  const run = Effect.runPromiseWith(core)
  void run(Context.get(core, LibraryEvents).all.pipe(
    // A burst, such as an import's pages coming in, rings once a second.
    Stream.groupedWithin(500, "1 second"),
    Stream.runForEach((changes) => {
      const byUser = Map.groupBy(changes, ({ userId }) => userId)
      const rings = Array.from(byUser, ([userId, theirs]) => ({ userId, message: encodeEvents(theirs.map(({ event }) => event)) }))
      // A missed ring only means a view that's refreshed later.
      return Effect.ignore(Effect.tryPromise(() => ringTabs(rings)))
    })
  ))
  const siteAt = (origin: string): Site => {
    const app = ServerRoutes.pipe(
      Layer.provideMerge(Layer.succeed(TabConnection, (userId) => Effect.succeed(HttpServerResponse.empty({ headers: { [TAB_OWNER]: userId } })))),
      Layer.provideMerge(AddressServices),
      Layer.provideMerge(Address.layerOf(origin)),
      Layer.provideMerge(Layer.succeedContext(core))
    )
    return HttpRouter.toWebHandler(app, {
      // Cloudflare logs every request already. What it can't see is why one broke.
      disableLogger: true,
      middleware: Effect.tapCause((cause) => Cause.hasDies(cause) ? Effect.logError("A request broke.", cause) : Effect.void)
    })
  }
  // Reminders, feeds and the trash need a first alarm even if nobody comes back.
  await wakeBy(Date.now() + 60_000)
  return {
    siteAt,
    /** Each request and each alarm can make a new round of requests to other sites. */
    newTurn: allowance.refill,
    /** After a change, makes sure its jobs and reminders happen even if this object is put to sleep first. */
    finishLater: async () => {
      await wakeBy(Math.max(await run(nextWork), Date.now() + 1000))
      await saveQuota()
    },
    /** Works through the jobs for a while, then sets the alarm for the next time there's something to do. */
    work: async () => {
      // Something may have asked for an earlier one meanwhile.
      await wakeBy(await run(workShift(allowance.isSpent)))
      await saveQuota()
    }
  }
}
