import { workerSettings } from "@aruvi/api/urls"
import { Effect, Schema } from "effect"
import { Reactivity } from "effect/reactivity"
import { Command, Component, Head, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import { logo } from "../components/Logo.ts"
import { Keys } from "../services/ApiClient.ts"
import { strings } from "../strings.ts"

const t = strings.setup

const SetupMessage = UiSchema.TaggedEnum({
  ClickedCheck: {},
  Checked: {}
})

/** Asks again who's here. Once Aruvi has both addresses, the page to create an account takes this one's place. */
class CheckSetup extends Command.Service<CheckSetup>()("aruvi/CheckSetup", { success: SetupMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const reactivity = yield* Reactivity.Reactivity
    return () => reactivity.invalidate([Keys.session]).pipe(Effect.andThen(Effect.sleep("2 seconds")), Effect.as(SetupMessage.Checked()))
  }))
}

/**
 * The first page of a new Aruvi: which two addresses it needs, and where on Cloudflare they go.
 * There's no form for them here, since whoever came first could make themselves the admin.
 */
export const SetupPage = Html.component({
  name: "SetupPage",
  props: Schema.Struct({}),
  model: Schema.Struct({ state: Schema.Literals(["waiting", "checking", "notYet"]) }),
  message: SetupMessage
}).make({
  init: () => ({ state: "waiting" }),
  update: {
    ClickedCheck: ($) => $.model.state === "checking" ? $.model : $.evolve({ state: "checking" }).run(CheckSetup.make()),
    Checked: ($) => $.evolve({ state: "notYet" })
  },
  head: () => [Head.title(t.title)],
  view: (h, model) => {
    const checking = model.state === "checking"
    const outside = (href: string) => ({ href, target: "_blank", rel: "noopener" })
    return h.main.class("centered-page").id("main").children(
      h.div.class("auth-card").children(
        h.header(logo(h), h.h1(t.title)),
        h.p.class("muted").children(t.hint),
        h.ol.class("setup-steps").children(
          h.li(t.domain, " ", h.a.attrs(outside("https://aruvi.praveenjuge.com/email#let-your-domain-send")).children(t.domainHelp)),
          h.li(
            h.p(t.variables),
            h.dl(
              h.dt(h.code("ADMIN_EMAIL")),
              h.dd(t.admin),
              h.dt(h.code("EMAIL_FROM")),
              h.dd(t.from)
            ),
            h.a.class("button", "primary", "block").attrs(outside(workerSettings(globalThis.location.hostname))).children(t.open)
          ),
          h.li(t.deploy)
        ),
        model.state === "notYet" && h.p.class("notice").attr("role", "status").children(t.notYet),
        Button(h, {
          element: h.button.class("button", "block"),
          props: { type: "button", disabled: checking, focusableWhenDisabled: true },
          onPress: SetupMessage.ClickedCheck()
        }).children(checking ? t.checking : t.check)
      )
    )
  }
}).pipe(Component.provide(CheckSetup.layer))
