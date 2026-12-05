import { Effect, Layer, Schema } from "effect"
import { Reactivity } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html, HtmlFiles } from "effect/ui/html"
import { ApiClient, Keys } from "../services/ApiClient.ts"
import { AuthClient } from "../services/AuthClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import { ImportFile } from "../services/Commands.ts"
import { strings } from "../strings.ts"
import { icon } from "./Icons.ts"

const t = strings.settings

const DataMessage = UiSchema.TaggedEnum({
  ClickedImport: {},
  ChoseImportFile: { files: Schema.Array(Schema.instanceOf(File)) },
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

/** Imports, exports of the whole library, and deleting the account with it. */
export const YourData = Html.component({
  name: "YourData",
  model: Schema.Struct({ confirming: Schema.Boolean, password: Schema.String, error: Schema.NullOr(Schema.String) }),
  message: DataMessage
}).make({
  init: () => ({ confirming: false, password: "", error: null }),
  update: ($, message) =>
    DataMessage.match(message, {
      ClickedImport: () =>
        $.run(HtmlFiles.pick(({ files }) => DataMessage.ChoseImportFile({ files }), { accept: [".html", ".htm", ".csv"] })),
      ChoseImportFile: ({ files: [file] }) => file === undefined ? $.model : $.run(ImportFile.make({ file }).pipe(Command.asNoop)),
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
    const importing = h.isRunning(ImportFile)
    return h.section.class("card-section").attr("aria-labelledby", "data-title").children(
      h.h2.id("data-title").children(t.data),
      h.p.class("muted").children(t.importHint),
      h.div(
        h.button.class("button").attrs({ type: "button", "aria-busy": `${importing}` }).disabled(importing)
          .on("click", DataMessage.ClickedImport()).children(icon(h, importing ? "loader" : "upload"), importing ? t.importing : t.importBookmarks)
      ),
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
  Component.provide(Layer.mergeAll(
    DeleteAccount.layer.pipe(Layer.provide(AuthClient.layer)),
    ImportFile.layer.pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))
  ))
)
