import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { run } from "./Cli.ts"
import { ConfigFile } from "./Session.ts"

run.pipe(
  Effect.provide(ConfigFile.layer.pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer)))),
  NodeRuntime.runMain
)
