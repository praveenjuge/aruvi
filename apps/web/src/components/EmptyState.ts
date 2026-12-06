import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"
import { icon, type IconName } from "./Icons.ts"

/**
 * What a list or page shows when there's nothing in it: a quiet icon, a
 * short title and, when it helps, one line on what to do next.
 */
export const emptyState = <M>(h: Html.H<M>, options: {
  readonly icon: IconName
  readonly title: string
  readonly hint?: string | undefined
  readonly action?: View.Content<M> | undefined
}) =>
  h.div.class("empty-state").attr("role", "status").children(
    h.span.class("empty-icon").children(icon(h, options.icon)),
    h.h2.class("empty-title").children(options.title),
    options.hint !== undefined && h.p.class("empty-hint").children(options.hint),
    options.action
  )
