import { CliServicesLive, runMain } from "@aruvi/core/Platform"
import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { run } from "./Cli.ts"
import { ConfigFile } from "./Session.ts"

run.pipe(
  Effect.provide(ConfigFile.layer.pipe(Layer.provideMerge(Layer.mergeAll(CliServicesLive, FetchHttpClient.layer)))),
  runMain
)
