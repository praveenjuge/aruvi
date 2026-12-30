import { SessionInfo } from "@aruvi/api/SessionApi"
import { Effect, Layer, Option, Schema } from "effect"
import { Reactivity } from "effect/reactivity"
import { Command, Component, Head, UiSchema, Validation, type View } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Form } from "effect/ui/kit"
import { textField } from "../components/Controls.ts"
import { workerSettings } from "@aruvi/api/urls"
import { setupSteps } from "../components/SetupSteps.ts"
import { emailNotice } from "../components/EmailNotice.ts"
import { logo } from "../components/Logo.ts"
import { AppRoute } from "../routes.ts"
import { Keys } from "../services/ApiClient.ts"
import { AuthClient } from "../services/AuthClient.ts"
import { strings } from "../strings.ts"

const t = strings.auth

const Mode = Schema.Literals(["register", "forgot"])

// Spaces around the address, as autofill and pasting leave, are trimmed before sending.
const [isEmail] = Validation.Rule.email()
const EmailForm = Validation.make({
  email: { required: t.emailRequired, rules: [[(value: string) => isEmail(value.trim(), {}), t.emailInvalid]] }
})

const EmailLinkMessage = UiSchema.TaggedEnum({
  UpdatedEmail: { value: Schema.String },
  Submitted: {},
  Asked: { email: Schema.String },
  Checked: {},
  Failed: { message: Schema.String },
  ClickedAgain: {}
})

class AskForLink extends Command.Service<AskForLink>()("aruvi/AskForLink", {
  args: { mode: Mode, email: Schema.String },
  success: EmailLinkMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    return ({ mode, email }) =>
      (mode === "register" ? auth.register(email) : auth.forgotPassword(email)).pipe(
        Effect.match({
          onSuccess: () => EmailLinkMessage.Asked({ email }),
          onFailure: ({ message }) => EmailLinkMessage.Failed({ message })
        })
      )
  }))
}

/** The email goes out after the answer, so whether Cloudflare took it shows a moment later. */
class CheckEmail extends Command.Service<CheckEmail>()("aruvi/CheckEmail", { success: EmailLinkMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const reactivity = yield* Reactivity.Reactivity
    return () => Effect.sleep("4 seconds").pipe(Effect.andThen(reactivity.invalidate([Keys.session])), Effect.as(EmailLinkMessage.Checked()))
  }))
}

/**
 * Asks for a link by email: to create an account, or to choose a new password.
 * What it says next is the same whether or not there's an account.
 */
export const EmailLinkPage = Html.component({
  name: "EmailLinkPage",
  props: Schema.Struct({ mode: Mode, registration: SessionInfo.fields.registration, email: SessionInfo.fields.email }),
  model: Schema.Struct({
    form: EmailForm.State,
    submitting: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    /** Where the link went. */
    sentTo: Schema.NullOr(Schema.String)
  }),
  message: EmailLinkMessage
}).make({
  init: () => ({ form: EmailForm.init({ email: "" }), submitting: false, error: null, sentTo: null }),
  update: {
    UpdatedEmail: ($, { value }) => $.evolve({ form: EmailForm.change("email", value) }),
    Submitted: ($) => {
      if ($.model.submitting) return $.model
      const form = EmailForm.submit($.model.form)
      return Option.match(EmailForm.validate(form).value, {
        onNone: () => $.evolve({ form: () => form }),
        onSome: ({ email }) =>
          $.evolve({ form: () => form, submitting: true, error: null }).run(AskForLink.make({ mode: $.props.mode, email: email.trim() }))
      })
    },
    Asked: ($, { email }) => $.evolve({ submitting: false, sentTo: email }).run(CheckEmail.make()),
    Checked: ($) => $.model,
    Failed: ($, { message }) => $.evolve({ submitting: false, error: message }),
    ClickedAgain: ($) => $.evolve({ sentTo: null })
  },
  head: ($) => [Head.title($.props.mode === "register" ? t.signUpTitle : t.forgot)],
  view: (h, model) => {
    const { mode, registration, email } = h.props
    const registering = mode === "register"
    // Refused, it may still work the next time. With nothing filled in, it can't.
    const sentTo = email === "ready" ? model.sentTo : null
    const closed = registering && registration === "closed"
    const { fields } = EmailForm.validate(model.form)
    const link = (href: string, text: string) => h.p.class("alt").children(h.a.attr("href", href).children(text))
    const form = () =>
      Form(h, {
        onEmit: () => EmailLinkMessage.Submitted(),
        view: (form) =>
          form.root(h.form).children(
            h.p.class("muted").children(first ? strings.setup.account : registering ? t.registerHint : t.forgotHint),
            textField(h, {
              key: "email",
              label: t.email,
              type: "email",
              value: fields.email.value,
              check: fields.email,
              autocomplete: "email",
              onUpdate: (value) => EmailLinkMessage.UpdatedEmail({ value })
            }),
            model.error !== null && h.p.class("notice", "error").attr("role", "alert").children(model.error),
            Button(h, {
              element: h.button.class("button", "primary", "block"),
              props: { type: "submit", disabled: model.submitting, focusableWhenDisabled: true }
            }).children(model.submitting ? t.sendingLink : t.sendLink)
          )
      })
    const title = sentTo !== null ? t.sentTitle : registering ? t.signUpTitle : t.forgot
    // The admin's own account is part of setting up a new Aruvi.
    const first = registering && registration === "admin"
    const body: ReadonlyArray<View.Input<typeof EmailLinkMessage.Type>> = [
      emailNotice(h, email),
      first && email === "refused" && h.p(
        h.a.class("button").attrs({ href: workerSettings(globalThis.location.hostname), target: "_blank", rel: "noopener" }).children(strings.setup.open)
      ),
      ...(sentTo !== null
        ? [
          h.p.class("notice").attr("role", "status").children(registering ? t.sentRegister(sentTo) : t.sentForgot(sentTo)),
          h.p.class("muted").children(first ? strings.setup.accountSent : t.sentHint),
          h.p.class("alt").children(
            h.button.class("button", "quiet", "small").attr("type", "button").on("click", EmailLinkMessage.ClickedAgain()).children(t.sendAgain)
          )
        ]
        : closed
        ? [h.p.class("notice").children(t.registrationClosed)]
        : email === "missing"
        ? []
        : [form()])
    ]
    return first
      ? setupSteps(h, { current: 3, title }, ...body)
      : h.main.class("centered-page").id("main").children(
        h.div.class("auth-card").children(h.header(logo(h), h.h1(title)), ...body, link(AppRoute.SignIn.href(), t.signInInstead))
      )
  }
}).pipe(
  Component.provide(Layer.merge(AskForLink.layer.pipe(Layer.provide(AuthClient.layer)), CheckEmail.layer))
)
