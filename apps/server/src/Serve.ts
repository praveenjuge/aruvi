import { BunHttpServer } from "@effect/platform-bun"
import { AppConfig } from "@aruvi/core/AppConfig"
import { Config, Effect, Layer, Logger, References } from "effect"
import { HttpRouter } from "effect/http"
import { Routes, Services } from "./App.ts"

const Startup = Layer.effectDiscard(Effect.gen(function*() {
  const config = yield* AppConfig
  yield* Effect.logInfo("Aruvi is starting").pipe(Effect.annotateLogs({
    version: config.version,
    dataDir: config.dataDir,
    publicUrl: config.publicUrl,
    storage: config.s3 === undefined ? "disk" : "s3"
  }))
}))

/**
 * Every address: `::` takes IPv4 too, but can't be bound where the kernel has
 * IPv6 turned off, so fall back to every IPv4 address there.
 */
const anyAddress = Effect.tryPromise(() => Bun.serve({ hostname: "::", port: 0, fetch: () => new Response() }).stop(true)).pipe(
  Effect.as("::"),
  Effect.orElseSucceed(() => "0.0.0.0")
)

const HttpServer = Layer.unwrap(Effect.gen(function*() {
  const config = yield* AppConfig
  const hostname = yield* anyAddress
  return HttpRouter.serve(Routes).pipe(Layer.provide(BunHttpServer.layer({ port: config.port, hostname })))
}))

/**
 * Readable logs by default, or one JSON object per line with
 * `ARUVI_LOG_FORMAT=json` for log collectors. `ARUVI_LOG_LEVEL` hides quieter
 * entries.
 */
const Logging = Layer.unwrap(Effect.gen(function*() {
  const format = yield* Config.Literals(["pretty", "json"], "ARUVI_LOG_FORMAT").pipe(Config.withDefault("pretty"))
  const level = yield* Config.LogLevel("ARUVI_LOG_LEVEL").pipe(Config.withDefault("Info"))
  return Layer.mergeAll(
    Logger.layer([format === "json" ? Logger.consoleJson : Logger.defaultLogger]),
    Layer.succeed(References.MinimumLogLevel, level)
  )
}))

const Main = Layer.mergeAll(Startup, HttpServer).pipe(
  Layer.provide(Services),
  Layer.provide(AppConfig.layer),
  Layer.provide(Logging)
)

/** Runs the server until the process is stopped. `aruvi serve` loads this lazily. */
export const serve = Layer.launch(Main)
