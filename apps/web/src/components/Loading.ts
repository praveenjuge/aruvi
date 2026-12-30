import type { Html } from "effect/ui/html"
import { strings } from "../strings.ts"

/** The one sign that something is on its way. `start.ts` keeps the app covered while any of these is in it. */
export const loading = <M>(h: Html.H<M>, className?: string) =>
  h.div.class("loading", className).attrs({ role: "status", "aria-busy": "true", "aria-label": strings.loading, "data-loading": "" })
    .children(h.span.class("spinner").attr("aria-hidden", "true"))
