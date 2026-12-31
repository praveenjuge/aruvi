import { PASSWORD_LENGTH } from "@aruvi/api/AuthErrors"
import { Effect, Layer, Option, Redacted, Schema } from "effect"
import { Reactivity } from "effect/reactivity"
import { Command, Component, UiSchema, Validation } from "effect/ui"
import { Html } from "effect/ui/html"
import { formDialog, textField } from "../../components/Controls.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { AuthClient } from "../../services/AuthClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { strings } from "../../strings.ts"
import { settingRow } from "./Parts.ts"

const t = strings.settings

const Secret = Schema.Redacted(Schema.String)
const empty = Redacted.make("")

const PasswordForm = Validation.make({
  current: { value: Secret, required: strings.auth.passwordRequired },
  next: {
    value: Secret,
    required: strings.auth.passwordTooShort,
    rules: [[(next) => Redacted.value(next).length >= PASSWORD_LENGTH.min, strings.auth.passwordTooShort]]
  }
})
const blank = PasswordForm.init({ current: empty, next: empty })

const PasswordMessage = UiSchema.TaggedEnum({
  ClickedChange: {},
  ClickedCancel: {},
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
        Effect.tap(() => reactivity.invalidate(["sessions"])),
        Effect.tap(() => changes.notify(t.passwordChanged)),
        Effect.match({
          onSuccess: () => PasswordMessage.Changed(),
          onFailure: ({ code, message }) => code === "INVALID_PASSWORD" ? PasswordMessage.RejectedCurrent() : PasswordMessage.Failed({ message })
        })
      )
  }))
}

export const PasswordRow = Html.component({
  name: "PasswordRow",
  model: Schema.Struct({ open: Schema.Boolean, form: PasswordForm.State, saving: Schema.Boolean, error: Schema.NullOr(Schema.String) }),
  message: PasswordMessage
}).make({
  init: () => ({ open: false, form: blank, saving: false, error: null }),
  update: {
    ClickedChange: () => ({ open: true, form: blank, saving: false, error: null }),
    ClickedCancel: ($) => $.model.saving ? $.model : $.evolve({ open: false }),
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
    return settingRow(
      h,
      { title: strings.auth.password, hint: t.passwordHint },
      h.button.class("button").attrs({ type: "button", "aria-label": t.changePassword }).on("click", PasswordMessage.ClickedChange()).children(t.change),
      formDialog(
        h,
        {
          key: "password",
          open: model.open,
          title: t.changePassword,
          hint: t.passwordHint,
          submit: model.saving ? strings.auth.passwordSaving : strings.auth.passwordSave,
          disabled: model.saving,
          error: model.error,
          onSubmit: PasswordMessage.Submitted(),
          onClose: PasswordMessage.ClickedCancel()
        },
        textField(h, {
          key: "current-password",
          label: t.currentPassword,
          type: "password",
          autocomplete: "current-password",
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
        })
      )
    )
  }
}).pipe(
  Component.provide(
    ChangePassword.layer.pipe(Layer.provide(AuthClient.layer), Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))
  )
)
