import { Effect, Layer, Option, Redacted, Schema } from "effect"
import { Reactivity } from "effect/reactivity"
import { Command, Component, UiSchema, Validation } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Form } from "effect/ui/kit"
import { textField } from "../../components/Controls.ts"
import { icon } from "../../components/Icons.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { AuthClient } from "../../services/AuthClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { strings } from "../../strings.ts"

const t = strings.settings

const Secret = Schema.Redacted(Schema.String)
const empty = Redacted.make("")

const PasswordForm = Validation.make({
  current: { value: Secret, required: strings.auth.passwordRequired },
  next: {
    value: Secret,
    required: strings.auth.passwordTooShort,
    rules: [[(next) => Redacted.value(next).length >= 10, strings.auth.passwordTooShort]]
  }
})
const blank = PasswordForm.init({ current: empty, next: empty })

const PasswordMessage = UiSchema.TaggedEnum({
  ClickedChange: {},
  ClickedCancel: {},
  // Passwords travel redacted, so the message log never shows them.
  UpdatedCurrent: { value: Secret },
  UpdatedNext: { value: Secret },
  Submitted: {},
  Changed: {},
  RejectedCurrent: {},
  Failed: { message: Schema.String }
})

class ChangePassword extends Command.Service<ChangePassword>()("aruvi/ChangePassword", {
  args: { current: Secret, next: Secret },
  success: PasswordMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return (input) =>
      auth.changePassword(input).pipe(
        // The other devices just went from the list further down.
        Effect.tap(() => reactivity.invalidate(["sessions"])),
        Effect.tap(() => changes.notify(t.passwordChanged)),
        Effect.match({
          onSuccess: () => PasswordMessage.Changed(),
          onFailure: ({ message }) => /invalid password/i.test(message) ? PasswordMessage.RejectedCurrent() : PasswordMessage.Failed({ message })
        })
      )
  }))
}

/** Chooses a new password, for someone who knows the one they have. */
export const PasswordSection = Html.component({
  name: "PasswordSection",
  model: Schema.Struct({ open: Schema.Boolean, form: PasswordForm.State, saving: Schema.Boolean, error: Schema.NullOr(Schema.String) }),
  message: PasswordMessage
}).make({
  init: () => ({ open: false, form: blank, saving: false, error: null }),
  update: {
    ClickedChange: ($) => $.evolve({ open: true }),
    // Closing lets go of the passwords, so they aren't kept for next time.
    ClickedCancel: ($) => $.model.saving ? $.model : { open: false, form: blank, saving: false, error: null },
    UpdatedCurrent: ($, { value }) => $.evolve({ form: PasswordForm.change("current", value) }),
    UpdatedNext: ($, { value }) => $.evolve({ form: PasswordForm.change("next", value) }),
    Submitted: ($) => {
      if ($.model.saving) return $.model
      const form = PasswordForm.submit($.model.form)
      return Option.match(PasswordForm.validate(form).value, {
        onNone: () => $.evolve({ form: () => form }),
        onSome: (passwords) => $.evolve({ form: () => form, saving: true, error: null }).run(ChangePassword.make(passwords))
      })
    },
    Changed: () => ({ open: false, form: blank, saving: false, error: null }),
    RejectedCurrent: ($) => $.evolve({ saving: false, form: PasswordForm.reject({ current: [t.wrongPassword] }) }),
    Failed: ($, { message }) => $.evolve({ saving: false, error: message })
  },
  view: (h, model) => {
    const { current, next } = PasswordForm.validate(model.form).fields
    return h.section.class("card-section").attr("aria-labelledby", "password-title").children(
      h.div.class("section-intro").children(
        h.h2.id("password-title").children(strings.auth.password),
        h.p.class("setting-hint").children(t.passwordHint)
      ),
      model.open
        ? Form(h, {
          onEmit: () => PasswordMessage.Submitted(),
          view: (form) =>
            form.root(h.form.class("stack")).children(
              textField(h, {
                key: "current-password",
                label: t.currentPassword,
                type: "password",
                autocomplete: "current-password",
                autofocus: true,
                value: Redacted.value(current.value),
                check: current,
                onUpdate: (value) => PasswordMessage.UpdatedCurrent({ value: Redacted.make(value) })
              }),
              textField(h, {
                key: "new-password",
                label: strings.auth.newPassword,
                type: "password",
                autocomplete: "new-password",
                value: Redacted.value(next.value),
                check: next,
                onUpdate: (value) => PasswordMessage.UpdatedNext({ value: Redacted.make(value) })
              }),
              model.error !== null && h.p.class("notice", "error").attr("role", "alert").children(model.error),
              h.div.class("row-actions").children(
                Button(h, {
                  element: h.button.class("button", "primary"),
                  props: { type: "submit", disabled: model.saving, focusableWhenDisabled: true }
                }).children(model.saving ? strings.auth.passwordSaving : strings.auth.passwordSave),
                h.button.class("button", "quiet").attr("type", "button").on("click", PasswordMessage.ClickedCancel()).children(t.cancel)
              )
            )
        })
        : h.div.children(
          h.button.class("button").attr("type", "button").on("click", PasswordMessage.ClickedChange()).children(icon(h, "key"), t.changePassword)
        )
    )
  }
}).pipe(
  Component.provide(
    ChangePassword.layer.pipe(Layer.provide(AuthClient.layer), Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))
  )
)
