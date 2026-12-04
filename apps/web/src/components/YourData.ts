import { Effect, Layer, Schema } from "effect"
import { Reactivity } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Keys } from "../services/ApiClient.ts"
import { AuthClient } from "../services/AuthClient.ts"
import { strings } from "../strings.ts"
import { icon } from "./Icons.ts"

const t = strings.settings

const DataMessage = UiSchema.TaggedEnum({
  ClickedDelete: {},
  ClickedCancel: {},
  UpdatedPassword: { value: Schema.String },
  SubmittedDelete: {},
  FailedDelete: { message: Schema.String },
  Deleted: {}
})

class DeleteAccount extends Command.Service<DeleteAccount>()("aruvi/DeleteAccount", {
  args: { password: Schema.String },
  success: DataMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    const reactivity = yield* Reactivity.Reactivity
    return ({ password }) =>
      auth.deleteAccount(password).pipe(
        // With the account gone, the session check sends the app back to sign-in.
        Effect.andThen(reactivity.invalidate([Keys.session])),
        Effect.as(DataMessage.Deleted()),
        Effect.catch((error) => Effect.succeed(DataMessage.FailedDelete({ message: error.message })))
      )
  }))
}

/** Exports of the whole library, and deleting the account with it. */
export const YourData = Html.component({
  name: "YourData",
  model: Schema.Struct({ confirming: Schema.Boolean, password: Schema.String, error: Schema.NullOr(Schema.String) }),
  message: DataMessage
}).make({
  init: () => ({ confirming: false, password: "", error: null }),
  update: ($, message) =>
    DataMessage.match(message, {
      ClickedDelete: () => $.evolve({ confirming: true }),
      ClickedCancel: () => $.evolve({ confirming: false, password: "", error: null }),
      UpdatedPassword: ({ value }) => $.evolve({ password: value }),
      SubmittedDelete: () =>
        $.model.password === "" ? $ : $.evolve({ error: null }).run(DeleteAccount.make({ password: $.model.password })),
      FailedDelete: ({ message }) => $.evolve({ error: message }),
      Deleted: () => $.evolve({ password: "" })
    }),
  view: (h, model) => {
    const busy = h.isRunning(DeleteAccount)
    return h.section.class("card-section").attr("aria-labelledby", "data-title").children(
      h.h2.id("data-title").children(t.data),
      h.div.class("row-actions").children(
        h.a.class("button").attrs({ href: "/api/v1/export/markdown", download: "" }).children(icon(h, "download"), t.exportMarkdown),
        h.a.class("button").attrs({ href: "/api/v1/export/bookmarks", download: "" }).children(icon(h, "download"), t.exportBookmarks)
      ),
      // Deleting asks for the password in a second step, so it never happens by accident.
      model.confirming
        ? h.form.class("inline-form").on("submit", DataMessage.SubmittedDelete()).children(
          h.label.class("visually-hidden").attr("for", "delete-password").children(t.deletePassword),
          h.input.class("input").id("delete-password")
            .attrs({ type: "password", autocomplete: "current-password", placeholder: t.deletePassword, required: "", autofocus: "" })
            .value(model.password).on("input", ({ value }) => DataMessage.UpdatedPassword({ value })),
          h.button.class("button", "danger").attr("type", "submit").disabled(busy || model.password === "").children(t.deleteConfirm),
          h.button.class("button", "quiet").attr("type", "button").on("click", DataMessage.ClickedCancel()).children(t.cancel)
        )
        : h.div(
          h.button.class("button", "danger").attr("type", "button").on("click", DataMessage.ClickedDelete()).children(icon(h, "trash"), t.deleteAccount)
        ),
      model.error !== null && h.p.class("notice", "error").attr("role", "alert").children(model.error)
    )
  }
}).pipe(
  Component.provide(DeleteAccount.layer.pipe(Layer.provide(AuthClient.layer)))
)
