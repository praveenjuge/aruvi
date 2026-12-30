import type { Html } from "effect/ui/html"
import logoUrl from "../favicon.svg"

export const logo = <M>(h: Html.H<M>) => h.img.class("logo").attrs({ src: logoUrl, alt: "", width: "32", height: "32" })
