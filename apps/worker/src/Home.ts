import { AppConfig } from "@aruvi/core/AppConfig"
import { DurableStorage, FilesBucket, HttpServicesLive, meterWrites } from "@aruvi/core/Platform"
import { Backups } from "@aruvi/core/ops/Backups"
import { WriteQuota } from "@aruvi/core/WriteQuota"
import { Cause, Effect, Layer, Logger, Redacted, Scope } from "effect"
import { version } from "../../../package.json"
import { backUp, loadBackup } from "./Backup.ts"

/** Aruvi as reached at one address. */
export interface Site {
  readonly handler: (request: Request) => Promise<Response>
  readonly dispose: () => Promise<void>
}

const DAY = 86_400_000

/** What the accounts and each library have in common: a Durable Object's database, its backups, its alarm, and what it wrote today. */
export const openHome = async (options: {
  readonly storage: DurableObjectStorage
  readonly files: R2Bucket
  /** Where this one's backups are. */
  readonly backups: string
  /** What the owner chose while deploying, or nothing. */
  readonly setupPassword: string
  /** How many more rows background work may write today, after this many. */
  readonly rowsLeft: (written: number, day: number) => number
}) => {
  const { files } = options
  const meter = await meterWrites(options.storage, options.rowsLeft)
  const restored = await loadBackup(options.storage, files, options.backups)
  const { storage } = meter
  const backups: Backups["Service"] = {
    make: () => meter.whileBackingUp(() => backUp(options.storage, files, options.backups)),
    due: () => {
      const changedAt = meter.changedAt()
      return changedAt === null ? Number.POSITIVE_INFINITY : changedAt + DAY
    }
  }
  return {
    storage,
    meter,
    backups,
    /** Whether the database was lost and came back from a backup. */
    restored,
    /** Sets the alarm for `time`, unless it goes off before that already. */
    wakeBy: async (time: number) => {
      if (time === Number.POSITIVE_INFINITY) return
      const alarm = await storage.getAlarm()
      if (alarm === null || alarm > time) await storage.setAlarm(time)
    },
    platform: Layer.mergeAll(
      Layer.succeed(AppConfig, AppConfig.of({ setupPassword: Redacted.make(options.setupPassword), version })),
      HttpServicesLive,
      Logger.layer([Logger.consoleJson]),
      Layer.succeed(DurableStorage, storage),
      Layer.succeed(FilesBucket, files),
      Layer.succeed(WriteQuota, meter.quota),
      Layer.succeed(Backups, backups)
    )
  }
}

/** Never closed: Cloudflare stops the object without a word, and SQLite keeps what was written. */
export const startServices = <A, E>(services: Layer.Layer<A, E>) => Effect.runPromise(Layer.buildWithScope(services, Scope.makeUnsafe()))

/** Cloudflare logs every request already. What it can't see is why one broke. */
export const logBreak = (cause: Cause.Cause<unknown>) => Cause.hasDies(cause) ? Effect.logError("A request broke.", cause) : Effect.void
