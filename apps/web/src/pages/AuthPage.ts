import { Effect, Layer, Schema } from "effect"
import { Command, Component, Head, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { AppRoute } from "../routes.ts"
import { AuthClient } from "../services/AuthClient.ts"
import { Reactivity } from "effect/reactivity"
import { Keys } from "../services/ApiClient.ts"
import { strings } from "../strings.ts"

const t = strings.auth

export const AuthMode = Schema.Literals(["signIn", "signUp"])
export type AuthMode = typeof AuthMode.Type

const AuthMessage = UiSchema.TaggedEnum({
  UpdatedName: { value: Schema.String },
  UpdatedEmail: { value: Schema.String },
  UpdatedPassword: { value: Schema.String },
  SubmittedForm: {},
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

class SignIn extends Command.Service<SignIn>()("aruvi/SignIn", {
  args: { email: Schema.String, password: Schema.String },
  success: AuthMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    const reactivity = yield* Reactivity.Reactivity
    return (input) => toMessage(auth.signIn(input).pipe(Effect.tap(() => reactivity.invalidate([Keys.session]))))
  }))
}

class SignUp extends Command.Service<SignUp>()("aruvi/SignUp", {
  args: { name: Schema.String, email: Schema.String, password: Schema.String },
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

const field = (
  h: Html.H<typeof AuthMessage.Type>,
  options: {
    readonly id: string
    readonly label: string
    readonly type: string
    readonly value: string
    readonly autocomplete: string
    readonly hint?: string
    readonly onInput: (value: string) => typeof AuthMessage.Type
  }
) =>
  h.div.class("field").children(
    h.label.attr("for", options.id).children(options.label),
    h.input
      .class("input")
      .id(options.id)
      .attrs({
        type: options.type,
        name: options.id,
        autocomplete: options.autocomplete,
        required: "",
        ...(options.hint === undefined ? {} : { "aria-describedby": `${options.id}-hint` })
      })
      .value(options.value)
      .on("input", ({ value }) => options.onInput(value)),
    options.hint !== undefined && h.p.class("hint").id(`${options.id}-hint`).children(options.hint)
  )

export const AuthPage = Html.component({
  name: "AuthPage",
  props: Schema.Struct({ mode: AuthMode, firstRun: Schema.Boolean, signupOpen: Schema.Boolean }),
  model: Schema.Struct({
    name: Schema.String,
    email: Schema.String,
    password: Schema.String,
    error: Schema.NullOr(Schema.String)
  }),
  message: AuthMessage,
  events: AuthEvents
}).make({
  init: () => ({ name: "", email: "", password: "", error: null }),
  update: {
    UpdatedName: ($, { value }) => $.evolve({ name: value }),
    UpdatedEmail: ($, { value }) => $.evolve({ email: value }),
    UpdatedPassword: ($, { value }) => $.evolve({ password: value }),
    SubmittedForm: ($) => {
      const { name, email, password } = $.model
      return $.props.mode === "signUp"
        ? $.evolve({ error: null }).run(SignUp.make({ name: name.trim(), email: email.trim(), password }))
        : $.evolve({ error: null }).run(SignIn.make({ email: email.trim(), password }))
    },
    ClickedPasskey: ($) => $.evolve({ error: null }).run(SignInWithPasskey.make()),
    SucceededAuth: ($) => $.evolve({ password: "" }).emit(AuthEvents.Authenticated()),
    Redirecting: ($) => $.evolve({ password: "" }),
    FailedAuth: ($, { message }) => $.evolve({ error: message })
  },
  head: ($) => [Head.title($.props.mode === "signUp" ? t.signUpTitle : t.signInTitle)],
  view: (h, model) => {
    const { mode, firstRun, signupOpen } = h.props
    const signingUp = mode === "signUp"
    const busy = h.isRunning(SignIn) || h.isRunning(SignUp) || h.isRunning(SignInWithPasskey)
    const title = firstRun ? t.firstRunTitle : signingUp ? t.signUpTitle : t.signInTitle
    const intro = firstRun ? t.firstRunIntro : signingUp ? t.signUpIntro : t.signInIntro
    const closed = signingUp && !signupOpen
    return h.main.class("centered-page").id("main").children(
      h.div.class("auth-card").children(
        h.header(
          h.span.class("wordmark").children(strings.appName),
          h.h1(title),
          h.p(intro)
        ),
        closed
          ? h.p.class("notice").children(t.signupClosed)
          : h.form.attr("novalidate", "").on("submit", AuthMessage.SubmittedForm()).children(
            signingUp && field(h, {
              id: "name",
              label: t.name,
              type: "text",
              value: model.name,
              autocomplete: "name",
              onInput: (value) => AuthMessage.UpdatedName({ value })
            }),
            field(h, {
              id: "email",
              label: t.email,
              type: "email",
              value: model.email,
              autocomplete: signingUp ? "email" : "username webauthn",
              onInput: (value) => AuthMessage.UpdatedEmail({ value })
            }),
            field(h, {
              id: "password",
              label: t.password,
              type: "password",
              value: model.password,
              autocomplete: signingUp ? "new-password" : "current-password",
              ...(signingUp ? { hint: t.passwordHint } : {}),
              onInput: (value) => AuthMessage.UpdatedPassword({ value })
            }),
            model.error !== null && h.p.class("notice", "error").attr("role", "alert").children(model.error),
            h.button.class("button", "primary", "block").attr("type", "submit").disabled(busy).children(
              signingUp ? (busy ? t.signingUp : t.signUp) : (busy ? t.signingIn : t.signIn)
            )
          ),
        !signingUp && h.div.class("divider").children(t.or),
        !signingUp && h.button.class("button", "block").attr("type", "button").disabled(busy)
          .on("click", AuthMessage.ClickedPasskey()).children(t.passkey),
        !firstRun && h.p.class("alt").children(
          signingUp
            ? [t.haveAccount, " ", h.a.attr("href", AppRoute.SignIn.href()).children(t.signInInstead)]
            : signupOpen && [t.noAccount, " ", h.a.attr("href", AppRoute.SignUp.href()).children(t.createOne)]
        )
      )
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(SignIn.layer, SignUp.layer, SignInWithPasskey.layer).pipe(Layer.provide(AuthClient.layer))
  )
)
