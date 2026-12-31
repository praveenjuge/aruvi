import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { AtomRegistry, Reactivity } from "effect/reactivity"
import { Router } from "effect/ui"
import { BrowserHost, BrowserRouter } from "effect/ui/html"
import { loadLanguage } from "./i18n.ts"
import { AppRoute } from "./routes.ts"

/** Longer than this and a page still loading is better than a cover. */
const PATIENCE = 8_000

/** What pictures get on top of that, since one slow site shouldn't hold everything up. */
const PICTURES = 1_000

const picturesInView = () =>
  Promise.all(
    [...document.querySelectorAll<HTMLImageElement>("#app img")]
      .filter((picture) => !picture.complete && picture.getBoundingClientRect().top < innerHeight)
      .map((picture) => new Promise<void>((settled) => {
        picture.addEventListener("load", () => settled(), { once: true })
        picture.addEventListener("error", () => settled(), { once: true })
      }))
  )

/** Takes the loading screen in `index.html` away once the first page is whole, so nothing is seen arriving piece by piece. */
const uncover = () => {
  const app = document.getElementById("app")!
  const cover = document.getElementById("cover")
  if (cover === null) return
  const lift = () => {
    cover.classList.add("is-done")
    setTimeout(() => cover.remove(), 300)
  }
  const done = () => {
    observer.disconnect()
    clearTimeout(timer)
    void Promise.race([picturesInView(), new Promise((late) => setTimeout(late, PICTURES))]).then(lift)
  }
  const isWhole = () => app.childElementCount > 0 && app.querySelector("[data-loading]") === null
  // A frame later, since one part can finish just before the next starts loading.
  const look = () => isWhole() && requestAnimationFrame(() => isWhole() && done())
  const observer = new MutationObserver(look)
  observer.observe(app, { childList: true, subtree: true })
  const timer = setTimeout(done, PATIENCE)
  look()
}

/** Shows the app. `base` is the path it lives under, when that isn't the whole site, as in the demo. */
export const start = async ({ base = "", opening = Layer.empty }: { readonly base?: string; readonly opening?: Layer.Layer<never, never, Reactivity.Reactivity> } = {}) => {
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
    Layer.provide(opening),
    Layer.provide([
      BrowserRouter.layer({ routes: AppRoute, base }),
      FetchHttpClient.layer,
      Reactivity.layer,
      AtomRegistry.layer,
      DevTools
    ])
  )

  Layer.launch(Main).pipe(Effect.runFork)
  uncover()
}
