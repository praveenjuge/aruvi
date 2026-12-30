import { SessionInfo } from "@aruvi/api/SessionApi"
import { Effect, Layer, Option, Redacted, Schema } from "effect"
import { Command, Component, Head, UiSchema, Validation } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Form } from "effect/ui/kit"
import { textField } from "../components/Controls.ts"
import { emailNotice } from "../components/EmailNotice.ts"
import { logo } from "../components/Logo.ts"
import { AppRoute } from "../routes.ts"
import { AuthClient } from "../services/AuthClient.ts"
import { Reactivity } from "effect/reactivity"
import { Keys } from "../services/ApiClient.ts"
import { strings } from "../strings.ts"

const t = strings.auth

const Secret = Schema.Redacted(Schema.String)

// Spaces around the address, as autofill and pasting leave, are trimmed before sending.
const [isEmail] = Validation.Rule.email()
const SignInForm = Validation.make({
  email: { required: t.emailRequired, rules: [[(value: string) => isEmail(value.trim(), {}), t.emailInvalid]] },
  password: { value: Secret, required: t.passwordRequired }
})

const AuthMessage = UiSchema.TaggedEnum({
  UpdatedEmail: { value: Schema.String },
  // The password travels redacted, so the message log never shows it.
  UpdatedPassword: { value: Secret },
  UpdatedCode: { value: Schema.String },
  SubmittedForm: {},
  SubmittedCode: {},
  ClickedBack: {},
  NeedsCode: {},
  SucceededAuth: {},
  Redirecting: {},
  FailedAuth: { message: Schema.String }
})

const AuthEvents = UiSchema.TaggedEnum({
  Authenticated: {}
})

const toMessage = Effect.match({
  // An OAuth sign-in redirects back to the agent; nothing to do here.
  onSuccess: (result: { redirecting: boolean }) => result.redirecting ? AuthMessage.Redirecting() : AuthMessage.SucceededAuth(),
  onFailure: (error: { message: string }) => AuthMessage.FailedAuth({ message: error.message })
})

class SignIn extends Command.Service<SignIn>()("aruvi/SignIn", {
  args: { email: Schema.String, password: Secret },
  success: AuthMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    const reactivity = yield* Reactivity.Reactivity
    return (input) =>
      auth.signIn(input).pipe(
        Effect.tap((result) => result.needsCode ? Effect.void : reactivity.invalidate([Keys.session])),
        Effect.match({
          onSuccess: (result) =>
            result.needsCode ? AuthMessage.NeedsCode() : result.redirecting ? AuthMessage.Redirecting() : AuthMessage.SucceededAuth(),
          onFailure: (error) => AuthMessage.FailedAuth({ message: error.message })
        })
      )
  }))
}

class VerifyCode extends Command.Service<VerifyCode>()("aruvi/VerifyCode", {
  args: { code: Schema.String },
  success: AuthMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    const reactivity = yield* Reactivity.Reactivity
    // Better Auth's words for a wrong or stale code are terse; these say what to do.
    return ({ code }) =>
      toMessage(
        auth.verifyCode(code).pipe(
          Effect.tap(() => reactivity.invalidate([Keys.session])),
          Effect.mapError((error) => ({ message: /cookie|expired|too many/i.test(error.message) ? t.codeExpired : t.codeWrong }))
        )
      )
  }))
}

/** The second step: a code from the authenticator app, or a backup code. */
const codeStep = (h: Html.H<typeof AuthMessage.Type>, model: { submitting: boolean; error: string | null; code: string }) =>
  h.main.class("centered-page").id("main").children(
    h.div.class("auth-card").children(
      h.header(logo(h), h.h1(t.codeTitle)),
      h.p.class("muted").children(t.codeHint),
      h.form.attr("novalidate", "").on("submit", AuthMessage.SubmittedCode()).children(
        textField(h, {
          key: "code",
          label: t.code,
          value: model.code,
          autocomplete: "one-time-code",
          autofocus: true,
          onUpdate: (value) => AuthMessage.UpdatedCode({ value })
        }),
        model.error !== null && h.p.class("notice", "error").attr("role", "alert").children(model.error),
        h.button.class("button", "primary", "block").attrs({ type: "submit" }).disabled(model.submitting)
          .children(model.submitting ? t.verifying : t.verify)
      ),
      h.p.class("alt").children(
        h.button.class("button", "quiet", "small").attr("type", "button").on("click", AuthMessage.ClickedBack()).children(t.codeBack)
      )
    )
  )

const blank = SignInForm.init({ email: "", password: Redacted.make("") })

export const AuthPage = Html.component({
  name: "AuthPage",
  props: Schema.Struct({
    registration: SessionInfo.fields.registration,
    email: SessionInfo.fields.email
  }),
  model: Schema.Struct({
    form: SignInForm.State,
    submitting: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    // After the password, when two-step sign-in is on.
    askingCode: Schema.Boolean,
    code: Schema.String
  }),
  message: AuthMessage,
  events: AuthEvents
}).make({
  init: () => ({ form: blank, submitting: false, error: null, askingCode: false, code: "" }),
  update: {
    UpdatedEmail: ($, { value }) => $.evolve({ form: SignInForm.change("email", value) }),
    UpdatedPassword: ($, { value }) => $.evolve({ form: SignInForm.change("password", value) }),
    SubmittedForm: ($) => {
      if ($.model.submitting) return $.model
      const form = SignInForm.submit($.model.form)
      const checked = SignInForm.validate(form)
      return Option.match(checked.value, {
        onNone: () => $.evolve({ form: () => form }),
        onSome: ({ email, password }) =>
          $.evolve({ form: () => form, submitting: true, error: null }).run(SignIn.make({ email: email.trim(), password }))
      })
    },
    UpdatedCode: ($, { value }) => $.evolve({ code: value }),
    NeedsCode: ($) => $.evolve({ form: SignInForm.change("password", Redacted.make("")), submitting: false, askingCode: true, code: "" }),
    SubmittedCode: ($) => {
      if ($.model.submitting) return $.model
      if ($.model.code.trim() === "") return $.evolve({ error: t.codeRequired })
      return $.evolve({ submitting: true, error: null }).run(VerifyCode.make({ code: $.model.code.trim() }))
    },
    ClickedBack: ($) => $.evolve({ askingCode: false, code: "", error: null }),
    // Once signed in, the form lets go of the password.
    SucceededAuth: ($) => $.evolve({ form: SignInForm.change("password", Redacted.make("")), submitting: false }).emit(AuthEvents.Authenticated()),
    Redirecting: ($) => $.evolve({ form: SignInForm.change("password", Redacted.make("")) }),
    // A code step that ran out goes back to the password.
    FailedAuth: ($, { message }) => $.evolve({ submitting: false, error: message, askingCode: $.model.askingCode && message !== t.codeExpired })
  },
  head: () => [Head.title(t.signInTitle)],
  view: (h, model) => {
    const { registration, email } = h.props
    const busy = model.submitting
    if (model.askingCode) return codeStep(h, model)
    const { fields } = SignInForm.validate(model.form)
    return h.main.class("centered-page").id("main").children(
      h.div.class("auth-card").children(
        h.header(logo(h), h.h1(t.signInTitle)),
        emailNotice(h, email),
        Form(h, {
          onEmit: () => AuthMessage.SubmittedForm(),
          view: (form) =>
            form.root(h.form).children(
              textField(h, {
                key: "email",
                label: t.email,
                type: "email",
                value: fields.email.value,
                check: fields.email,
                autocomplete: "username",
                onUpdate: (value) => AuthMessage.UpdatedEmail({ value })
              }),
              // The value is unwrapped only to fill the input, and wrapped again as it leaves.
              textField(h, {
                key: "password",
                label: t.password,
                type: "password",
                value: Redacted.value(fields.password.value),
                check: fields.password,
                autocomplete: "current-password",
                onUpdate: (value) => AuthMessage.UpdatedPassword({ value: Redacted.make(value) })
              }),
              model.error !== null && h.p.class("notice", "error").attr("role", "alert").children(model.error),
              Button(h, {
                element: h.button.class("button", "primary", "block"),
                props: { type: "submit", disabled: busy, focusableWhenDisabled: true }
              }).children(busy ? t.signingIn : t.signIn)
            )
        }),
        h.p.class("alt").children(h.a.attr("href", AppRoute.Password.href({ search: {} })).children(t.forgot)),
        registration !== "closed" && h.p.class("alt").children(h.a.attr("href", AppRoute.SignUp.href()).children(t.signUpInstead))
      )
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(SignIn.layer, VerifyCode.layer).pipe(Layer.provide(AuthClient.layer))
  )
)
