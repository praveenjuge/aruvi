import type { Html } from "effect/ui/html"
import logoUrl from "../favicon.svg"

/** Aruvi's mark: falling water. Decorative, since the name is always beside it or in the heading. */
export const logo = <M>(h: Html.H<M>) => h.img.class("logo").attrs({ src: logoUrl, alt: "", width: "32", height: "32" })
