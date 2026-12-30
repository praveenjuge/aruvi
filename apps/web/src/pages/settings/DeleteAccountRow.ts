import { Effect, Layer, Option, Redacted, Schema } from "effect"
import { Reactivity } from "effect/reactivity"
import { Command, Component, UiSchema, Validation } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Form } from "effect/ui/kit"
import { confirmDialog, textField } from "../../components/Controls.ts"
import { Keys } from "../../services/ApiClient.ts"
import { AuthClient } from "../../services/AuthClient.ts"
import { strings } from "../../strings.ts"
import { settingRow } from "./Parts.ts"

const t = strings.settings

const Secret = Schema.Redacted(Schema.String)

const DeleteForm = Validation.make({
  password: { value: Secret, required: strings.auth.passwordRequired }
})

const blank = DeleteForm.init({ password: Redacted.make("") })

const DeleteMessage = UiSchema.TaggedEnum({
  ClickedDelete: {},
  ClickedCancel: {},
  UpdatedPassword: { value: Secret },
  SubmittedDelete: {},
  FailedDelete: { message: Schema.String },
  Deleted: {}
})

class DeleteAccount extends Command.Service<DeleteAccount>()("aruvi/DeleteAccount", {
  args: { password: Secret },
  success: DeleteMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    const reactivity = yield* Reactivity.Reactivity
    return ({ password }) =>
      auth.deleteAccount(password).pipe(
        Effect.andThen(reactivity.invalidate([Keys.session])),
        Effect.as(DeleteMessage.Deleted()),
        Effect.catch((error) => Effect.succeed(DeleteMessage.FailedDelete({ message: error.message })))
      )
  }))
}

export const DeleteAccountRow = Html.component({
  name: "DeleteAccountRow",
  model: Schema.Struct({ confirming: Schema.Boolean, form: DeleteForm.State, deleting: Schema.Boolean }),
  message: DeleteMessage
}).make({
  init: () => ({ confirming: false, form: blank, deleting: false }),
  update: {
    ClickedDelete: ($) => $.evolve({ confirming: true }),
    ClickedCancel: ($) => $.model.deleting ? $.model : $.evolve({ confirming: false, form: () => blank }),
    UpdatedPassword: ($, { value }) => $.evolve({ form: DeleteForm.change("password", value) }),
    SubmittedDelete: ($) => {
      if ($.model.deleting) return $.model
      const form = DeleteForm.submit($.model.form)
      return Option.match(DeleteForm.validate(form).value, {
        onNone: () => $.evolve({ form: () => form }),
        onSome: ({ password }) => $.evolve({ form: () => form, deleting: true }).run(DeleteAccount.make({ password }))
      })
    },
    FailedDelete: ($, { message }) => $.evolve({ deleting: false, form: DeleteForm.reject({ password: [message] }) }),
    Deleted: ($) => $.evolve({ form: () => blank, deleting: false })
  },
  view: (h, model) => {
    const { password } = DeleteForm.validate(model.form).fields
    return settingRow(
      h,
      { title: t.deleteAccount, hint: t.deleteHint },
      confirmDialog(h, {
        key: "delete-account",
        open: model.confirming,
        trigger: h.button.class("button", "danger").attr("aria-label", t.deleteAccount).children(t.deleteOpen),
        title: t.deleteTitle,
        description: t.deleteDescription,
        cancelLabel: strings.cancel,
        onOpen: DeleteMessage.ClickedDelete(),
        onClose: DeleteMessage.ClickedCancel(),
        body: Form(h, {
          onEmit: () => DeleteMessage.SubmittedDelete(),
          view: (form) =>
            form.root(h.form.id("delete-account")).children(
              textField(h, {
                key: "password",
                label: strings.auth.password,
                type: "password",
                autocomplete: "current-password",
                value: Redacted.value(password.value),
                check: password,
                onUpdate: (value) => DeleteMessage.UpdatedPassword({ value: Redacted.make(value) })
              })
            )
        }),
        confirm: Button(h, {
          element: h.button.class("button", "danger").attr("form", "delete-account"),
          props: { type: "submit", disabled: model.deleting, focusableWhenDisabled: true }
        }).children(t.deleteConfirm)
      })
    )
  }
}).pipe(Component.provide(DeleteAccount.layer.pipe(Layer.provide(AuthClient.layer))))
