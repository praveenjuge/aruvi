import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"
import { Input } from "effect/ui/kit"
import { strings } from "../strings.ts"
import { icon } from "./Icons.ts"

export const appBar = <M>(h: Html.H<M>, options: {
  readonly title?: string | undefined
  readonly crumbs?: ReadonlyArray<{ readonly href: string; readonly label: string }> | undefined
  readonly back?: { readonly href: string; readonly label: string } | undefined
  readonly titleId?: string | undefined
  readonly search?: View.Content<M> | undefined
  readonly actions?: ReadonlyArray<View.Content<M> | false | null | undefined> | undefined
}) => {
  const crumbs = options.crumbs ?? []
  const title = h.h1.class(options.search === undefined ? "app-bar-title" : "visually-hidden")
  return h.header.class("app-bar").children(
    h.div.class("app-bar-trail").children(
      crumbs.length > 0 && h.nav.class("app-bar-crumbs").attr("aria-label", strings.breadcrumb).children(
        crumbs.map((crumb) =>
          h.span.key(crumb.href).class("app-bar-crumb").children(
            h.a.attr("href", crumb.href).children(crumb.label),
            h.span.class("app-bar-sep").attr("aria-hidden", "true").children(icon(h, "chevronRight"))
          )
        )
      ),
      options.back !== undefined &&
        h.a.class("app-bar-back").attr("href", options.back.href).children(icon(h, "chevronLeft"), h.span(options.back.label)),
      options.title !== undefined && (options.titleId === undefined ? title : title.id(options.titleId)).attr("title", options.title).children(options.title),
      options.search
    ),
    options.actions !== undefined && h.div.class("app-bar-actions").children(...options.actions)
  )
}

/** The search that fills a page's header. */
export const searchField = <M>(h: Html.H<M>, options: {
  readonly id: string
  readonly value: string
  readonly label: string
  readonly placeholder: string
  readonly onUpdate: (value: string) => M
}) =>
  h.div.class("header-search").children(
    icon(h, "search"),
    h.label.class("visually-hidden").attr("for", options.id).children(options.label),
    Input(h, {
      element: h.input.class("header-search-input").id(options.id),
      props: { value: options.value },
      onUpdate: ({ value }) => options.onUpdate(value)
    }).attrs({ type: "search", placeholder: options.placeholder, autocomplete: "off", spellcheck: "false", "aria-keyshortcuts": "/" }),
    h.kbd.class("keycap", "search-key").attr("aria-hidden", "true").children("/")
  )
