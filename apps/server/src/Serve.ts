import { BunHttpServer } from "@effect/platform-bun"
import { AppConfig } from "@aruvi/core/AppConfig"
import { VectorSupport } from "@aruvi/core/Database"
import { Effect, Layer } from "effect"
import { HttpRouter } from "effect/http"
import { Routes, Services } from "./App.ts"

const Startup = Layer.effectDiscard(Effect.gen(function*() {
  const config = yield* AppConfig
  const vectors = yield* VectorSupport
  yield* Effect.logInfo("Aruvi is starting").pipe(Effect.annotateLogs({
    version: process.env.ARUVI_VERSION ?? "dev",
    dataDir: config.dataDir,
    publicUrl: config.publicUrl,
    storage: config.s3 === undefined ? "disk" : "s3",
    semanticSearch: vectors.available ? "available" : "unavailable"
  }))
}))

const HttpServer = Layer.unwrap(Effect.gen(function*() {
  const config = yield* AppConfig
  return HttpRouter.serve(Routes).pipe(Layer.provide(BunHttpServer.layer({ port: config.port })))
}))

const Main = Layer.mergeAll(Startup, HttpServer).pipe(
  Layer.provide(Services),
  Layer.provide(AppConfig.layer)
)

/** Runs the server until the process is stopped. `aruvi serve` loads this lazily. */
export const serve = Layer.launch(Main)
