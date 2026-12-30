import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"
import { strings } from "../strings.ts"
import { icon } from "./Icons.ts"

/**
 * The bar at the top of every signed-in page: where you are, how to go back
 * up, and the page's own controls on the right. The workspace draws the logo
 * and sidebar button beside it, so together they read as one header.
 */
export const appBar = <M>(h: Html.H<M>, options: {
  /** Left out when the page itself starts with its heading. */
  readonly title?: string | undefined
  /** Pages above this one, outermost first, each a link back. */
  readonly crumbs?: ReadonlyArray<{ readonly href: string; readonly label: string }> | undefined
  /** One link back, shown instead of a trail when there's no title. */
  readonly back?: { readonly href: string; readonly label: string } | undefined
  readonly titleId?: string | undefined
  /** A search field that fills the bar. The title is then only for screen readers. */
  readonly search?: View.Content<M> | undefined
  /** The page's own controls, shown on the right. */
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
