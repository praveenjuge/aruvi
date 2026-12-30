import { SessionInfo } from "@aruvi/api/SessionApi"
import { workerSettings } from "@aruvi/api/urls"
import { Effect, Schema } from "effect"
import { Reactivity } from "effect/reactivity"
import { Command, Component, Head, UiSchema } from "effect/ui"
import { Html, HtmlSubscription } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import { icon } from "../components/Icons.ts"
import { setupSteps } from "../components/SetupSteps.ts"
import { Keys } from "../services/ApiClient.ts"
import { strings } from "../strings.ts"

const t = strings.setup
const guide = "https://aruvi.praveenjuge.com/email"

/** Cloudflare takes up to a minute to bring new variables to a Worker. */
const LOOKS = 15

const SetupMessage = UiSchema.TaggedEnum({
  PickedStep: { step: Schema.Literals([1, 2]) },
  ClickedCopy: { name: Schema.String },
  Copied: { name: Schema.String },
  ForgotCopy: { name: Schema.String },
  ClickedOpen: {},
  /** Pressed Check again, or came back from Cloudflare. */
  Look: {},
  Looked: {}
})

class CopyName extends Command.Service<CopyName>()("aruvi/CopyName", { args: { name: Schema.String }, success: SetupMessage }) {
  static readonly layer = this.toLayer(Effect.succeed(({ name }) =>
    Effect.tryPromise(() => navigator.clipboard.writeText(name)).pipe(
      Effect.as(SetupMessage.Copied({ name })),
      // The name can still be selected by hand.
      Effect.orElseSucceed(() => SetupMessage.ForgotCopy({ name }))
    )))
}

class ForgetCopy extends Command.Service<ForgetCopy>()("aruvi/ForgetCopy", { args: { name: Schema.String }, success: SetupMessage }) {
  static readonly layer = this.toLayer(Effect.succeed(({ name }) => Effect.as(Effect.sleep("2 seconds"), SetupMessage.ForgotCopy({ name }))))
}

/** Asks again who's here. Once Aruvi has both addresses, the step to create an account takes this page's place. */
class LookAgain extends Command.Service<LookAgain>()("aruvi/LookAgain", { success: SetupMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const reactivity = yield* Reactivity.Reactivity
    return () => reactivity.invalidate([Keys.session]).pipe(Effect.andThen(Effect.sleep("4 seconds")), Effect.as(SetupMessage.Looked()))
  }))
}

/**
 * The first page of a new Aruvi: the domain its emails come from, and the two addresses it needs on Cloudflare.
 * There's no form for them here, since whoever came first could make themselves the admin.
 */
export const SetupPage = Html.component({
  name: "SetupPage",
  props: Schema.Struct({ addresses: SessionInfo.fields.addresses }),
  model: Schema.Struct({
    step: Schema.Literals([1, 2]),
    copied: Schema.NullOr(Schema.String),
    /** They went to Cloudflare's settings, so coming back means there may be something new. */
    opened: Schema.Boolean,
    /** How many more times to look for the addresses, or nothing before the first time. */
    left: Schema.NullOr(Schema.Finite)
  }),
  message: SetupMessage
}).make({
  // Someone who already added something has a domain in mind.
  init: ({ props: { addresses } }) => ({
    step: addresses === null || (addresses.admin === "missing" && addresses.from === "missing") ? 1 : 2,
    copied: null,
    opened: false,
    left: null
  }),
  update: {
    PickedStep: ($, { step }) => $.evolve({ step }),
    ClickedCopy: ($, { name }) => $.run(CopyName.make({ name })),
    Copied: ($, { name }) => $.evolve({ copied: name }).run(ForgetCopy.make({ name })),
    ForgotCopy: ($, { name }) => $.evolve({ copied: (copied) => copied === name ? null : copied }),
    ClickedOpen: ($) => $.evolve({ opened: true }),
    Look: ($) => ($.model.left ?? 0) > 0 ? $.model : $.evolve({ left: LOOKS }).run(LookAgain.make()),
    Looked: ($) => {
      const left = ($.model.left ?? 1) - 1
      return left > 0 ? $.evolve({ left }).run(LookAgain.make()) : $.evolve({ left })
    }
  },
  subscriptions: ({ model }) => model.opened ? [HtmlSubscription.onWindow("focus", () => SetupMessage.Look())] : [],
  head: () => [Head.title(t.title)],
  view: (h, model) => {
    const outside = (href: string) => ({ href, target: "_blank", rel: "noopener" })
    const looking = (model.left ?? 0) > 0
    /** Cloudflare may hide what they typed, so this says how it looks from here. */
    const status = (state: "ready" | "missing" | "invalid") =>
      state === "ready"
        ? h.dd.class("setup-ready").children(icon(h, "check"), t.addressReady)
        : state === "invalid"
        ? h.dd.class("setup-invalid").children(t.addressInvalid)
        : model.left !== null && h.dd(h.strong(t.addressMissing))
    const variable = (name: string, hint: string, state: "ready" | "missing" | "invalid" = "missing") =>
      h.div.class("setup-variable").children(
        h.div(h.dt(h.code(name)), h.dd(hint), status(state)),
        Button(h, {
          element: h.button.class("button", "small").attr("aria-label", t.copyName(name)),
          props: { type: "button" },
          onPress: SetupMessage.ClickedCopy({ name })
        }).children(icon(h, model.copied === name ? "check" : "copy"), model.copied === name ? t.copied : t.copy)
      )
    const body = model.step === 1
      ? [
        h.p(t.domain),
        h.p.class("muted").children(
          t.domainFree, " ",
          h.a.attrs(outside(`${guide}#on-the-free-plan-verify-your-own-address`)).children(t.domainFreeHelp)
        ),
        h.div.class("setup-actions").children(
          h.a.class("button", "primary").attrs(outside("https://dash.cloudflare.com/?to=/:account/email-service/sending")).children(icon(h, "externalLink"), t.domainOpen),
          Button(h, {
            element: h.button.class("button"),
            props: { type: "button" },
            onPress: SetupMessage.PickedStep({ step: 2 })
          }).children(t.domainNext)
        ),
        h.p(h.a.attrs(outside(`${guide}#let-your-domain-send`)).children(t.guide))
      ]
      : [
        h.p(t.addresses),
        h.dl(variable("ADMIN_EMAIL", t.admin, h.props.addresses?.admin), variable("EMAIL_FROM", t.from, h.props.addresses?.from)),
        h.p(t.deploy),
        h.div.class("setup-actions").children(
          h.a.class("button", "primary").attrs(outside(workerSettings(globalThis.location.hostname))).on("click", SetupMessage.ClickedOpen())
            .children(icon(h, "externalLink"), t.open),
          Button(h, {
            element: h.button.class("button"),
            props: { type: "button", disabled: looking, focusableWhenDisabled: true },
            onPress: SetupMessage.Look()
          }).children(looking ? t.checking : t.check)
        ),
        model.left !== null && h.p.class("notice").attr("role", "status").children(looking ? t.looking : t.notYet)
      ]
    return setupSteps(h, { current: model.step, onPick: (step) => SetupMessage.PickedStep({ step }) }, ...body)
  }
}).pipe(Component.provide([CopyName.layer, ForgetCopy.layer, LookAgain.layer]))
