import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { AtomRegistry, Reactivity } from "effect/reactivity"
import { Router } from "effect/ui"
import { BrowserHost, BrowserRouter } from "effect/ui/html"
import { loadLanguage } from "./i18n.ts"
import { AppRoute } from "./routes.ts"

/** Shows the app. `base` is the path it lives under, when that isn't the whole site, as in the demo. */
export const start = async ({ base = "" }: { readonly base?: string } = {}) => {
  // The words go in before any screen module loads, since some keep strings at load.
  await loadLanguage()
  const { App } = await import("./App.ts")

  const DevTools = import.meta.env.DEV
    // oxlint-disable-next-line effecttsgo/experimental-api-usage -- development builds only
    ? (await import("@effect/ui-devtools/DevTools")).layer({ server: "http://127.0.0.1:4774" })
    : Layer.empty

  const Main = Layer.suspend(() =>
    BrowserHost.mount(App, Router.props(AppRoute), document.getElementById("app")!)
  ).pipe(
    Layer.provide([
      BrowserRouter.layer({ routes: AppRoute, base }),
      FetchHttpClient.layer,
      Reactivity.layer,
      AtomRegistry.layer,
      DevTools
    ])
  )

  Layer.launch(Main).pipe(Effect.runFork)
}
