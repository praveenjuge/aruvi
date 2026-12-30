import { Effect, Layer, Option, Redacted, Schema } from "effect"
import { Command, Component, Head, UiSchema, Validation } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Form } from "effect/ui/kit"
import { textField } from "../components/Controls.ts"
import { logo } from "../components/Logo.ts"
import { AppRoute } from "../routes.ts"
import { Reactivity } from "effect/reactivity"
import { Keys } from "../services/ApiClient.ts"
import { AuthClient } from "../services/AuthClient.ts"
import { strings } from "../strings.ts"

const t = strings.auth

const Secret = Schema.Redacted(Schema.String)
const noPassword = Redacted.make("")

const PasswordForm = Validation.make({
  password: {
    value: Secret,
    required: t.passwordRequired,
    rules: [[(password) => Redacted.value(password).length >= 10, t.passwordTooShort]]
  }
})

const PasswordMessage = UiSchema.TaggedEnum({
  // Passwords travel redacted, so the message log never shows them.
  UpdatedPassword: { value: Secret },
  Submitted: {},
  /** They're signed in, and their library is opening. */
  Entering: {},
  /** The password is theirs, but signing in takes one more step. */
  Saved: {},
  Failed: { message: Schema.String }
})

class ChoosePassword extends Command.Service<ChoosePassword>()("aruvi/ChoosePassword", {
  args: { token: Schema.String, email: Schema.String, password: Secret },
  success: PasswordMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    const reactivity = yield* Reactivity.Reactivity
    // A code from their authenticator app is asked for on the sign-in page.
    const enter = (email: string, password: Redacted.Redacted<string>) =>
      auth.signIn({ email, password }).pipe(
        Effect.filterOrFail(({ needsCode }) => !needsCode),
        // Someone else may have used this browser, so nothing it kept for them stays.
        Effect.tap(() => Effect.sync(() => {
          navigator.serviceWorker?.controller?.postMessage({ type: "signed-out" })
          location.replace(AppRoute.Library.href({ search: {} }))
        })),
        Effect.as(PasswordMessage.Entering()),
        Effect.catch(() => Effect.as(reactivity.invalidate([Keys.session]), PasswordMessage.Saved()))
      )
    return ({ token, email, password }) =>
      auth.choosePassword({ token, password }).pipe(
        Effect.matchEffect({
          onSuccess: () => enter(email, password),
          onFailure: ({ message }) => Effect.succeed(PasswordMessage.Failed({ message: /token/i.test(message) ? t.linkUsed : message }))
        })
      )
  }))
}

/**
 * Where a personal link leads: someone chooses their password, their first or
 * a new one, and is in. Without a link, it says how to get one.
 */
export const PasswordPage = Html.component({
  name: "PasswordPage",
  props: Schema.Struct({ token: Schema.NullOr(Schema.String), email: Schema.NullOr(Schema.String) }),
  model: Schema.Struct({ form: PasswordForm.State, submitting: Schema.Boolean, error: Schema.NullOr(Schema.String), saved: Schema.Boolean }),
  message: PasswordMessage
}).make({
  init: () => ({ form: PasswordForm.init({ password: noPassword }), submitting: false, error: null, saved: false }),
  update: {
    UpdatedPassword: ($, { value }) => $.evolve({ form: PasswordForm.change("password", value) }),
    Submitted: ($) => {
      const { token, email } = $.props
      if ($.model.submitting || token === null || email === null) return $.model
      const form = PasswordForm.submit($.model.form)
      return Option.match(PasswordForm.validate(form).value, {
        onNone: () => $.evolve({ form: () => form }),
        onSome: ({ password }) => $.evolve({ form: () => form, submitting: true, error: null }).run(ChoosePassword.make({ token, email, password }))
      })
    },
    Entering: ($) => $.evolve({ form: PasswordForm.change("password", noPassword) }),
    Saved: ($) => $.evolve({ form: PasswordForm.change("password", noPassword), submitting: false, saved: true }),
    Failed: ($, { message }) => $.evolve({ submitting: false, error: message })
  },
  head: ($) => [Head.title($.props.token === null ? t.forgot : t.chooseTitle)],
  view: (h, model) => {
    const { token, email } = h.props
    const { password } = PasswordForm.validate(model.form).fields
    const form = () =>
      Form(h, {
        onEmit: () => PasswordMessage.Submitted(),
        view: (form) =>
          form.root(h.form).children(
            textField(h, {
              key: "password",
              label: t.password,
              hint: password._tag !== "Invalid" ? t.passwordTooShort : undefined,
              type: "password",
              value: Redacted.value(password.value),
              check: password,
              autocomplete: "new-password",
              onUpdate: (value) => PasswordMessage.UpdatedPassword({ value: Redacted.make(value) })
            }),
            model.error !== null && h.p.class("notice", "error").attr("role", "alert").children(model.error),
            Button(h, {
              element: h.button.class("button", "primary", "block"),
              props: { type: "submit", disabled: model.submitting, focusableWhenDisabled: true }
            }).children(model.submitting ? t.passwordSaving : t.passwordSave)
          )
      })
    const choosing = token !== null && !model.saved && (email !== null || model.submitting)
    return h.main.class("centered-page").id("main").children(
      h.div.class("auth-card").children(
        h.header(
          logo(h),
          h.h1(token === null ? t.forgot : t.chooseTitle),
          choosing && email !== null && h.p.class("muted").children(t.linkFor(email))
        ),
        ...(token === null
          ? [
            h.p.class("muted").children(t.forgotHint),
            h.p.class("muted").children(
              t.forgotOwner,
              " ",
              h.a.attrs({ href: "https://dash.cloudflare.com/?to=/:account/workers-and-pages", target: "_blank", rel: "noopener noreferrer" }).children(t.openCloudflare)
            )
          ]
          : model.saved
          ? [h.p.class("notice").attr("role", "status").children(t.passwordSaved)]
          : [choosing ? form() : h.p.class("notice").children(t.linkUsed)]),
        h.p.class("alt").children(h.a.attr("href", AppRoute.SignIn.href()).children(model.saved ? t.signIn : t.signInInstead))
      )
    )
  }
}).pipe(
  Component.provide(ChoosePassword.layer.pipe(Layer.provide(AuthClient.layer)))
)
