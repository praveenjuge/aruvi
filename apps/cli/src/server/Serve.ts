import { AppConfig } from "@aruvi/core/AppConfig"
import { ReachPrivateNetworks } from "@aruvi/core/extract/SafeFetch"
import { HttpServerLive } from "@aruvi/core/Platform"
import { Config, Effect, Layer, Logger, References } from "effect"
import { HttpRouter } from "effect/http"
import { Routes, Services } from "./BunApp.ts"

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
 * Listens on every address: `::` takes IPv4 too, but can't be bound where the
 * kernel has IPv6 turned off, so fall back to every IPv4 address there.
 */
const HttpServer = Layer.unwrap(Effect.gen(function*() {
  const config = yield* AppConfig
  const server = HttpServerLive({ port: config.port, hostname: "::" }).pipe(
    Layer.catchCause(() => HttpServerLive({ port: config.port, hostname: "0.0.0.0" }))
  )
  return HttpRouter.serve(Routes).pipe(Layer.provide(server))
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

/** As the Worker's setting of the same name. */
const Reach = Layer.effect(ReachPrivateNetworks, Config.Literals(["on", "off"], "ARUVI_REACH_PRIVATE_NETWORKS").pipe(Config.withDefault("off"), Effect.map((value) => value === "on")))

const Main = Layer.mergeAll(Startup, HttpServer).pipe(
  Layer.provide(Services),
  Layer.provide(Reach),
  Layer.provide(AppConfig.layer),
  Layer.provide(Logging)
)

/** Runs the server until the process is stopped. `aruvi serve` loads this lazily. */
export const serve = Layer.launch(Main)
