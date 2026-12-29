import { AddressServices, CoreServices, ServerRoutes } from "@aruvi/cli/server/App"
import { Address } from "@aruvi/core/Address"
import { AppConfig } from "@aruvi/core/AppConfig"
import { DurableStorage, FilesBucket, HttpServicesLive } from "@aruvi/core/platform/Cloudflare"
import { Cause, Effect, Layer, Logger, Redacted, Scope } from "effect"
import { HttpRouter } from "effect/http"
import { version } from "../../../package.json"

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
}

/** Opens the library in a Durable Object's storage and an R2 bucket, and starts its jobs. */
export const startLibrary = async ({ storage, files, setupPassword }: LibraryOptions) => {
  const platform = Layer.mergeAll(configWith(setupPassword), HttpServicesLive, Logger.layer([Logger.consoleJson])).pipe(
    Layer.provideMerge(Layer.mergeAll(Layer.succeed(DurableStorage, storage), Layer.succeed(FilesBucket, files)))
  )
  // Never closed: Cloudflare stops the object without a word, and SQLite keeps what was written.
  const core = await Effect.runPromise(
    CoreServices.pipe(Layer.provideMerge(platform), Layer.buildWithScope(Scope.makeUnsafe()))
  )
  const siteAt = (origin: string): Site => {
    const app = ServerRoutes.pipe(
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
  return { siteAt }
}
