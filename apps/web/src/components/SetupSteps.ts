import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"
import { strings } from "../strings.ts"
import { icon } from "./Icons.ts"
import { logo } from "./Logo.ts"

const t = strings.setup
const titles = [t.domainTitle, t.addressesTitle, strings.auth.signUpTitle, t.updatesTitle]

export type SetupStep = 1 | 2 | 3 | 4

/** A new Aruvi's setup, from its first page to the admin's library: every step, with the current one open. */
export const setupSteps = <M>(h: Html.H<M>, { current, title, onPick, after }: {
  readonly current: SetupStep
  /** Stands in for the step's own title while it asks for something else. */
  readonly title?: string
  /** Goes to a step that can be opened from the current one. */
  readonly onPick?: (step: 1 | 2) => M
  readonly after?: View.Input<M>
}, ...body: ReadonlyArray<View.Input<M>>) =>
  h.main.class("centered-page").id("main").children(
    h.div.class("auth-card", "setup").children(
      h.header(logo(h), h.h1(t.title), h.p.class("muted").children(t.hint)),
      h.ol.class("setup-steps").children(titles.map((own, index) => {
        const step = index + 1
        const open = step === current
        const done = step < current
        const name = open && title !== undefined ? title : own
        return h.li.key(String(step)).class(open ? "current" : done ? "done" : "ahead").attr("aria-current", open ? "step" : undefined).children(
          h.span.class("setup-mark").attr("aria-hidden", "true").children(done ? icon(h, "check") : String(step)),
          h.div.class("setup-step").children(
            h.h2(
              !open && onPick !== undefined && (step === 1 || step === 2)
                ? h.button.attr("type", "button").on("click", onPick(step)).children(name)
                : name,
              done && h.span.class("visually-hidden").children(` (${t.done})`)
            ),
            ...(open ? body : [])
          )
        )
      })),
      after
    )
  )
