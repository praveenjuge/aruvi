import type { SessionInfo } from "@aruvi/api/SessionApi"
import type { Html } from "effect/ui/html"
import { strings } from "../strings.ts"

const t = strings.auth

/** Says that nobody can get in by email yet, and how the owner changes that. It names no address, since anyone can read it. */
export const emailNotice = <M>(h: Html.H<M>, email: SessionInfo["email"]) =>
  email !== "ready" && h.p.class("notice").attr("role", "status").children(
    h.strong(t.emailMissing),
    " ",
    t.emailMissingHint,
    " ",
    h.a.attrs({ href: "https://aruvi.praveenjuge.com/email", target: "_blank", rel: "noopener" }).children(t.emailMissingHelp)
  )
