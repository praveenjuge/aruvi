import { Effect, Stream } from "effect"
import { type Component, Router, Subscription } from "effect/ui"
import type { Html } from "effect/ui/html"
import { loading } from "../components/Loading.ts"
import { strings } from "../strings.ts"

export const lazyFallback = <Msg>(h: Html.H<Msg>, screen: boolean) => (result: Component.Lazy.Result) =>
  result._tag === "Failure"
    ? h.div.class(screen ? "splash" : "page").attr("role", "alert").children(strings.errors.pageLoad)
    : loading(h, screen ? "splash" : undefined)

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
