import { Effect, Layer, Option, Redacted, Schema } from "effect"
import { Command, Component, Head, UiSchema, Validation } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Form } from "effect/ui/kit"
import { textField } from "../components/Controls.ts"
import { logo } from "../components/Logo.ts"
import { AppRoute } from "../routes.ts"
import { AuthClient } from "../services/AuthClient.ts"
import { Reactivity } from "effect/reactivity"
import { Keys } from "../services/ApiClient.ts"
import { strings } from "../strings.ts"

const t = strings.auth

const AuthMode = Schema.Literals(["signIn", "signUp"])
type AuthMode = typeof AuthMode.Type

const Secret = Schema.Redacted(Schema.String)

// Spaces around the address, as autofill and pasting leave, are trimmed before sending.
const [isEmail] = Validation.Rule.email()
const email = { required: t.emailRequired, rules: [[(value: string) => isEmail(value.trim(), {}), t.emailInvalid] as const] }

// Signing up checks the password's length, as the server does;
// signing in only needs something in each field. Both share one form state.
const SignUpForm = Validation.make({
  email,
  password: {
    value: Secret,
    required: t.passwordRequired,
    rules: [[(password) => Redacted.value(password).length >= 10, t.passwordTooShort]]
  }
})

const SignInForm = Validation.make({
  email,
  password: { value: Secret, required: t.passwordRequired }
})

export const AuthMessage = UiSchema.TaggedEnum({
  UpdatedEmail: { value: Schema.String },
  // The password travels redacted, so the message log never shows it.
  UpdatedPassword: { value: Secret },
  UpdatedCode: { value: Schema.String },
  SubmittedForm: {},
  SubmittedCode: {},
  ClickedBack: {},
  NeedsCode: {},
  ClickedPasskey: {},
  SucceededAuth: {},
  Redirecting: {},
  FailedAuth: { message: Schema.String }
})

export const AuthEvents = UiSchema.TaggedEnum({
  Authenticated: {}
})

const toMessage = Effect.match({
  // An OAuth sign-in redirects back to the agent; nothing to do here.
  onSuccess: (result: { redirecting: boolean }) => result.redirecting ? AuthMessage.Redirecting() : AuthMessage.SucceededAuth(),
  onFailure: (error: { message: string }) => AuthMessage.FailedAuth({ message: error.message })
})

export class SignIn extends Command.Service<SignIn>()("aruvi/SignIn", {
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

export class SignUp extends Command.Service<SignUp>()("aruvi/SignUp", {
  args: { email: Schema.String, password: Secret, invite: Schema.NullOr(Schema.String) },
  success: AuthMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    const reactivity = yield* Reactivity.Reactivity
    return (input) => toMessage(auth.signUp(input).pipe(Effect.tap(() => reactivity.invalidate([Keys.session]))))
  }))
}

class SignInWithPasskey extends Command.Service<SignInWithPasskey>()("aruvi/SignInWithPasskey", {
  success: AuthMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    const reactivity = yield* Reactivity.Reactivity
    return () => toMessage(auth.signInWithPasskey.pipe(Effect.tap(() => reactivity.invalidate([Keys.session]))))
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

const blank = SignUpForm.init({ email: "", password: Redacted.make("") })

export const AuthPage = Html.component({
  name: "AuthPage",
  props: Schema.Struct({ mode: AuthMode, firstRun: Schema.Boolean, signupOpen: Schema.Boolean, invite: Schema.NullOr(Schema.String) }),
  model: Schema.Struct({
    form: SignUpForm.State,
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
    UpdatedEmail: ($, { value }) => $.evolve({ form: SignUpForm.change("email", value) }),
    UpdatedPassword: ($, { value }) => $.evolve({ form: SignUpForm.change("password", value) }),
    SubmittedForm: ($) => {
      if ($.model.submitting) return $.model
      const signingUp = $.props.mode === "signUp"
      const form = SignUpForm.submit($.model.form)
      const checked = signingUp ? SignUpForm.validate(form) : SignInForm.validate(form)
      return Option.match(checked.value, {
        onNone: () => $.evolve({ form: () => form }),
        onSome: ({ email, password }) =>
          $.evolve({ form: () => form, submitting: true, error: null }).run(
            signingUp
              ? SignUp.make({ email: email.trim(), password, invite: $.props.invite })
              : SignIn.make({ email: email.trim(), password })
          )
      })
    },
    UpdatedCode: ($, { value }) => $.evolve({ code: value }),
    NeedsCode: ($) => $.evolve({ form: SignUpForm.change("password", Redacted.make("")), submitting: false, askingCode: true, code: "" }),
    SubmittedCode: ($) => {
      if ($.model.submitting) return $.model
      if ($.model.code.trim() === "") return $.evolve({ error: t.codeRequired })
      return $.evolve({ submitting: true, error: null }).run(VerifyCode.make({ code: $.model.code.trim() }))
    },
    ClickedBack: ($) => $.evolve({ askingCode: false, code: "", error: null }),
    ClickedPasskey: ($) => $.model.submitting ? $.model : $.evolve({ submitting: true, error: null }).run(SignInWithPasskey.make()),
    // Once signed in, the form lets go of the password.
    SucceededAuth: ($) => $.evolve({ form: SignUpForm.change("password", Redacted.make("")), submitting: false }).emit(AuthEvents.Authenticated()),
    Redirecting: ($) => $.evolve({ form: SignUpForm.change("password", Redacted.make("")) }),
    // A code step that ran out goes back to the password.
    FailedAuth: ($, { message }) => $.evolve({ submitting: false, error: message, askingCode: $.model.askingCode && message !== t.codeExpired })
  },
  head: ($) => [Head.title($.props.mode === "signUp" ? t.signUpTitle : t.signInTitle)],
  view: (h, model) => {
    const { mode, firstRun, signupOpen } = h.props
    const signingUp = mode === "signUp"
    const busy = model.submitting
    if (model.askingCode) return codeStep(h, model)
    const title = firstRun ? t.firstRunTitle : signingUp ? t.signUpTitle : t.signInTitle
    const closed = signingUp && !signupOpen
    const { fields } = signingUp ? SignUpForm.validate(model.form) : SignInForm.validate(model.form)
    return h.main.class("centered-page").id("main").children(
      h.div.class("auth-card").children(
        h.header(logo(h), h.h1(title)),
        closed
          ? h.p.class("notice").children(h.props.invite === null ? t.signupClosed : t.inviteUsed)
          : Form(h, {
            onEmit: () => AuthMessage.SubmittedForm(),
            view: (form) =>
              form.root(h.form).children(
                textField(h, {
                  key: "email",
                  label: t.email,
                  type: "email",
                  value: fields.email.value,
                  check: fields.email,
                  autocomplete: signingUp ? "email" : "username webauthn",
                  onUpdate: (value) => AuthMessage.UpdatedEmail({ value })
                }),
                // The value is unwrapped only to fill the input, and wrapped again as it leaves.
                textField(h, {
                  key: "password",
                  label: t.password,
                  type: "password",
                  value: Redacted.value(fields.password.value),
                  check: fields.password,
                  autocomplete: signingUp ? "new-password" : "current-password",
                  onUpdate: (value) => AuthMessage.UpdatedPassword({ value: Redacted.make(value) })
                }),
                model.error !== null && h.p.class("notice", "error").attr("role", "alert").children(model.error),
                Button(h, {
                  element: h.button.class("button", "primary", "block"),
                  props: { type: "submit", disabled: busy, focusableWhenDisabled: true }
                }).children(signingUp ? (busy ? t.signingUp : t.signUp) : (busy ? t.signingIn : t.signIn))
              )
          }),
        !signingUp && Button(h, {
          element: h.button.class("button", "block"),
          props: { disabled: busy, focusableWhenDisabled: true },
          onPress: AuthMessage.ClickedPasskey()
        }).children(t.passkey),
        !firstRun && (signingUp || signupOpen) && h.p.class("alt").children(
          signingUp
            ? h.a.attr("href", AppRoute.SignIn.href()).children(t.signInInstead)
            : h.a.attr("href", AppRoute.SignUp.href()).children(t.createOne)
        )
      )
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(SignIn.layer, SignUp.layer, SignInWithPasskey.layer, VerifyCode.layer).pipe(Layer.provide(AuthClient.layer))
  )
)
