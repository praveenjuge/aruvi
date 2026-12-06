import { Effect, Stream } from "effect"
import { type Component, Router, Subscription } from "effect/ui"
import type { Html } from "effect/ui/html"
import { strings } from "../strings.ts"

/**
 * What a page loaded on demand shows until its code arrives: nothing for the
 * moment that usually takes, and a note if it couldn't load. A whole-screen
 * page centres it like the app's own splash.
 */
export const lazyFallback = <Msg>(h: Html.H<Msg>, screen: boolean) => (result: Component.Lazy.Result) =>
  result._tag === "Failure"
    ? h.div.class(screen ? "splash" : "page").attr("role", "alert").children(strings.errors.pageLoad)
    : h.div.class(screen ? "splash" : "page").attr("aria-busy", "true")

/**
 * Keeps a navigation to a page loaded on demand from settling until its code
 * is here, so the router focuses the page's `[autofocus]` field and announces
 * it once it's drawn. `loaded` is the message that records the page arrived.
 */
export const awaitPage = <Msg>(
  page: { readonly name: string; readonly lazy: Component.Lazy.Any } | undefined,
  loadedPages: ReadonlyArray<string>,
  loaded: (name: string) => Msg
) =>
  page === undefined || loadedPages.includes(page.name)
    ? []
    : [
      Router.unsettled,
      Subscription.make(
        `load-page:${page.name}`,
        Stream.fromEffect(Effect.promise(() => page.lazy.preload()).pipe(Effect.as(loaded(page.name))))
      )
    ]
