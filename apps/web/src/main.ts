import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { AtomRegistry, Reactivity } from "effect/reactivity"
import { Router } from "effect/ui"
import { BrowserHost, BrowserRouter } from "effect/ui/html"
import { loadLanguage } from "./i18n.ts"
import { AppRoute } from "./routes.ts"

// The words go in before any screen module loads, since some keep strings at load.
await loadLanguage()
const { App } = await import("./App.ts")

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

/**
 * Offline reading: the service worker keeps the app and Read later, and is
 * asked to fetch Read later ahead when the app opens, comes back online, and
 * every hour it stays open.
 */
const showOffline = () => document.documentElement.toggleAttribute("data-offline", !navigator.onLine)
showOffline()
addEventListener("offline", showOffline)
addEventListener("online", showOffline)
if ("serviceWorker" in navigator) {
  const keepReadLater = () =>
    navigator.serviceWorker.ready.then((registration) => registration.active?.postMessage({ type: "keep-read-later" }), () => undefined)
  navigator.serviceWorker.register("/sw.js").then(() => setTimeout(keepReadLater, 5_000), () => undefined)
  addEventListener("online", keepReadLater)
  setInterval(keepReadLater, 60 * 60 * 1000)
}
