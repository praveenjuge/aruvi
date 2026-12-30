import type { SessionInfo } from "@aruvi/api/SessionApi"
import type { Html } from "effect/ui/html"
import { strings } from "../strings.ts"

const t = strings.auth
const guide = "https://aruvi.praveenjuge.com/email"

/** What's wrong with email, and where the owner reads how to fix it. */
const notices = {
  missing: { title: t.emailMissing, hint: t.emailMissingHint, help: t.emailMissingHelp, href: guide },
  refused: { title: t.emailRefused, hint: t.emailRefusedHint, help: t.emailRefusedHelp, href: `${guide}#if-cloudflare-refuses-the-email` }
}

/** Says that nobody can get in by email yet, and how the owner changes that. It names no address, since anyone can read it. */
export const emailNotice = <M>(h: Html.H<M>, email: SessionInfo["email"]) => {
  if (email === "ready") return false
  const { title, hint, help, href } = notices[email]
  return h.p.class("notice").attr("role", "status").children(
    h.strong(title),
    " ",
    hint,
    " ",
    h.a.attrs({ href, target: "_blank", rel: "noopener" }).children(help)
  )
}
