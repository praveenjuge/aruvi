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

const NewPasswordForm = Validation.make({
  password: {
    value: Secret,
    required: t.passwordRequired,
    rules: [[(password) => Redacted.value(password).length >= 10, t.passwordTooShort]]
  }
})

const SetupForm = Validation.make({ password: { value: Secret, required: t.setupPasswordRequired } })

const ResetMessage = UiSchema.TaggedEnum({
  // Passwords travel redacted, so the message log never shows them.
  UpdatedPassword: { value: Secret },
  Submitted: {},
  Saved: {},
  GotToken: { token: Schema.String },
  Failed: { message: Schema.String }
})

const ResetEvents = UiSchema.TaggedEnum({
  /** The setup password was right, and this token opens the next step. */
  GotToken: { token: Schema.String }
})

class SavePassword extends Command.Service<SavePassword>()("aruvi/SavePassword", {
  args: { token: Schema.String, password: Secret },
  success: ResetMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    const reactivity = yield* Reactivity.Reactivity
    return (input) =>
      auth.resetPassword(input).pipe(
        // Every session ends with the old password, this browser's too.
        Effect.tap(() => reactivity.invalidate([Keys.session])),
        Effect.match({
          onSuccess: () => ResetMessage.Saved(),
          onFailure: ({ message }) => ResetMessage.Failed({ message: /token/i.test(message) ? t.resetUsed : message })
        })
      )
  }))
}

class UseSetupPassword extends Command.Service<UseSetupPassword>()("aruvi/UseSetupPassword", {
  args: { password: Secret },
  success: ResetMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    return ({ password }) =>
      Effect.match(auth.resetOwner(password), {
        onSuccess: (token) => ResetMessage.GotToken({ token }),
        onFailure: ({ message }) => ResetMessage.Failed({ message })
      })
  }))
}

/**
 * For a forgotten password. A reset link chooses a new one; without a link,
 * the page says how to get one, and lets the owner in with the setup password.
 */
export const ResetPage = Html.component({
  name: "ResetPage",
  props: Schema.Struct({ token: Schema.NullOr(Schema.String), email: Schema.NullOr(Schema.String), hasSetupPassword: Schema.Boolean }),
  model: Schema.Struct({ form: NewPasswordForm.State, submitting: Schema.Boolean, error: Schema.NullOr(Schema.String), saved: Schema.Boolean }),
  message: ResetMessage,
  events: ResetEvents
}).make({
  init: () => ({ form: NewPasswordForm.init({ password: noPassword }), submitting: false, error: null, saved: false }),
  update: {
    UpdatedPassword: ($, { value }) => $.evolve({ form: NewPasswordForm.change("password", value) }),
    Submitted: ($) => {
      if ($.model.submitting) return $.model
      const { token } = $.props
      const form = NewPasswordForm.submit($.model.form)
      const checked = token === null ? SetupForm.validate(form) : NewPasswordForm.validate(form)
      return Option.match(checked.value, {
        onNone: () => $.evolve({ form: () => form }),
        onSome: ({ password }) =>
          $.evolve({ form: () => form, submitting: true, error: null }).run(
            token === null ? UseSetupPassword.make({ password }) : SavePassword.make({ token, password })
          )
      })
    },
    Saved: ($) => $.evolve({ form: NewPasswordForm.change("password", noPassword), submitting: false, saved: true }),
    GotToken: ($, { token }) => $.evolve({ form: () => NewPasswordForm.init({ password: noPassword }), submitting: false }).emit(ResetEvents.GotToken({ token })),
    Failed: ($, { message }) => $.evolve({ submitting: false, error: message })
  },
  head: ($) => [Head.title($.props.token === null ? t.forgot : t.resetTitle)],
  view: (h, model) => {
    const { token, email, hasSetupPassword } = h.props
    const choosing = token !== null
    const { fields } = choosing ? NewPasswordForm.validate(model.form) : SetupForm.validate(model.form)
    const form = () =>
      Form(h, {
        onEmit: () => ResetMessage.Submitted(),
        view: (form) =>
          form.root(h.form).children(
            textField(h, {
              key: choosing ? "new-password" : "setup-password",
              label: choosing ? t.newPassword : t.setupPassword,
              type: "password",
              value: Redacted.value(fields.password.value),
              check: fields.password,
              autocomplete: choosing ? "new-password" : "off",
              onUpdate: (value) => ResetMessage.UpdatedPassword({ value: Redacted.make(value) })
            }),
            model.error !== null && h.p.class("notice", "error").attr("role", "alert").children(model.error),
            Button(h, {
              element: h.button.class("button", "primary", "block"),
              props: { type: "submit", disabled: model.submitting, focusableWhenDisabled: true }
            }).children(choosing ? (model.submitting ? t.resetSaving : t.resetSave) : (model.submitting ? t.verifying : t.verify))
          )
      })
    return h.main.class("centered-page").id("main").children(
      h.div.class("auth-card").children(
        h.header(
          logo(h),
          h.h1(choosing ? t.resetTitle : t.forgot),
          choosing && email !== null && !model.saved && h.p.class("muted").children(t.resetFor(email))
        ),
        ...(model.saved
          ? [h.p.class("notice").attr("role", "status").children(t.resetDone)]
          : choosing
          ? [email === null ? h.p.class("notice").children(t.resetUsed) : form()]
          : [
            h.p.class("muted").children(t.forgotHint),
            hasSetupPassword && h.p.class("muted").children(t.forgotOwner),
            hasSetupPassword && form()
          ]),
        h.p.class("alt").children(h.a.attr("href", AppRoute.SignIn.href()).children(model.saved ? t.signIn : t.signInInstead))
      )
    )
  }
}).pipe(
  Component.provide(Layer.mergeAll(SavePassword.layer, UseSetupPassword.layer).pipe(Layer.provide(AuthClient.layer)))
)
