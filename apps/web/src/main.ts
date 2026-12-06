import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { AtomRegistry, Reactivity } from "effect/reactivity"
import { Router } from "effect/ui"
import { BrowserHost, BrowserRouter } from "effect/ui/html"
import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"

/** The Effect UI inspector, connected to the MCP server that `bun run dev` starts for agents. */
const DevTools = import.meta.env.DEV
  // oxlint-disable-next-line effecttsgo/experimental-api-usage -- development builds only
  ? (await import("@effect/ui-devtools/DevTools")).layer({ server: "http://127.0.0.1:4774" })
  : Layer.empty

const Main = Layer.suspend(() =>
  BrowserHost.mount(App, Router.props(AppRoute), document.getElementById("app")!)
).pipe(
  Layer.provide([
    BrowserRouter.layer({ routes: AppRoute }),
    FetchHttpClient.layer,
    Reactivity.layer,
    AtomRegistry.layer,
    DevTools
  ])
)

Layer.launch(Main).pipe(Effect.runFork)
