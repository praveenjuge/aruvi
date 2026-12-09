import { Effect, Layer, Option, Redacted, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, UiSchema, Validation } from "effect/ui"
import { Html, HtmlFiles } from "effect/ui/html"
import { Button, Form } from "effect/ui/kit"
import { ApiClient, Keys } from "../services/ApiClient.ts"
import { AuthClient } from "../services/AuthClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import { ImportFile, UpdateSettings } from "../services/Commands.ts"
import { GetSettings } from "../services/Library.ts"
import { strings } from "../strings.ts"
import { confirmDialog, settingSwitch, textField } from "./Controls.ts"
import { icon } from "./Icons.ts"

const t = strings.settings

const Secret = Schema.Redacted(Schema.String)

const DeleteForm = Validation.make({
  password: { value: Secret, required: strings.auth.passwordRequired }
})

const blank = DeleteForm.init({ password: Redacted.make("") })

export const DataMessage = UiSchema.TaggedEnum({
  ToggledSnapshots: { on: Schema.Boolean },
  ClickedImport: {},
  ChoseImportFile: { files: Schema.Array(Schema.instanceOf(File)) },
  ClickedDelete: {},
  ClickedCancel: {},
  UpdatedPassword: { value: Secret },
  SubmittedDelete: {},
  FailedDelete: { message: Schema.String },
  Deleted: {}
})

export class DeleteAccount extends Command.Service<DeleteAccount>()("aruvi/DeleteAccount", {
  args: { password: Secret },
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

/** Page snapshots, imports, exports of the whole library, and deleting the account with it. */
export const YourData = Html.component({
  name: "YourData",
  model: Schema.Struct({ confirming: Schema.Boolean, form: DeleteForm.State, deleting: Schema.Boolean }),
  message: DataMessage,
  queries: { settings: { query: GetSettings, args: () => ({}) } }
}).make({
  init: () => ({ confirming: false, form: blank, deleting: false }),
  update: ($, message) =>
    DataMessage.match(message, {
      ToggledSnapshots: ({ on }) => $.run(UpdateSettings.make({ patch: { snapshots: on } })),
      ClickedImport: () =>
        $.run(HtmlFiles.pick(({ files }) => DataMessage.ChoseImportFile({ files }), { accept: [".html", ".htm", ".csv", ".json", ".txt"] })),
      ChoseImportFile: ({ files: [file] }) => file === undefined ? $.model : $.run(ImportFile.make({ file }).pipe(Command.asNoop)),
      ClickedDelete: () => $.evolve({ confirming: true }),
      // Closing lets go of the password, so it isn't kept for next time.
      ClickedCancel: () => $.model.deleting ? $.model : $.evolve({ confirming: false, form: () => blank }),
      UpdatedPassword: ({ value }) => $.evolve({ form: DeleteForm.change("password", value) }),
      SubmittedDelete: () => {
        if ($.model.deleting) return $.model
        const form = DeleteForm.submit($.model.form)
        return Option.match(DeleteForm.validate(form).value, {
          onNone: () => $.evolve({ form: () => form }),
          onSome: ({ password }) => $.evolve({ form: () => form, deleting: true }).run(DeleteAccount.make({ password }))
        })
      },
      // The server's answer, such as a wrong password, shows on the field.
      FailedDelete: ({ message }) => $.evolve({ deleting: false, form: DeleteForm.reject({ password: [message] }) }),
      Deleted: () => $.evolve({ form: () => blank, deleting: false })
    }),
  view: (h, model) => {
    const importing = h.isRunning(ImportFile)
    const { password } = DeleteForm.validate(model.form).fields
    return h.section.class("card-section").attr("aria-labelledby", "data-title").children(
      h.h2.id("data-title").children(t.data),
      h.div.class("setting-rows").children(
        AsyncResult.isSuccess(h.queries.settings) && settingSwitch(h, {
          label: t.snapshotsTitle,
          hint: t.snapshotsHint,
          checked: h.queries.settings.value.snapshots,
          onToggle: (on) => DataMessage.ToggledSnapshots({ on })
        }),
        h.div.class("setting-row").children(
          h.div.class("setting-text").children(h.span.class("setting-title").children(t.importTitle), h.span.class("setting-hint").children(t.importHint)),
          h.button.class("button", "small").attrs({ type: "button", "aria-busy": `${importing}` }).disabled(importing)
            .on("click", DataMessage.ClickedImport()).children(icon(h, importing ? "loader" : "upload"), importing ? t.importing : t.importBookmarks)
        ),
        h.div.class("setting-row").children(
          h.div.class("setting-text").children(h.span.class("setting-title").children(t.exportTitle), h.span.class("setting-hint").children(t.exportHint)),
          h.div.class("row-actions").children(
            h.a.class("button", "small").attrs({ href: "/api/v1/export/markdown", download: "" }).children(icon(h, "download"), t.exportMarkdown),
            h.a.class("button", "small").attrs({ href: "/api/v1/export/bookmarks", download: "" }).children(icon(h, "download"), t.exportBookmarks)
          )
        ),
        h.div.class("setting-row").children(
          h.div.class("setting-text").children(
            h.span.class("setting-title").children(t.moreFormatsTitle),
            h.span.class("setting-hint").children(t.moreFormatsHint(`${globalThis.location.origin}/opds`))
          ),
          h.div.class("row-actions").children(
            h.a.class("button", "small", "quiet").attrs({ href: "/api/v1/export/markdown?style=logseq", download: "" }).children(t.exportLogseq),
            h.a.class("button", "small", "quiet").attrs({ href: "/api/v1/export/csv", download: "" }).children(t.exportCsv),
            h.a.class("button", "small", "quiet").attrs({ href: "/api/v1/export/epub", download: "" }).children(t.exportEpub)
          )
        ),
        h.div.class("setting-row").children(
          h.div.class("setting-text").children(h.span.class("setting-title").children(t.deleteAccount), h.span.class("setting-hint").children(t.deleteHint)),
          // Deleting asks for the password in a dialog, so it never happens by accident.
          h.div(confirmDialog(h, {
            key: "delete-account",
            open: model.confirming,
            trigger: h.button.class("button", "small", "danger").children(icon(h, "trash"), t.deleteAccount),
            title: t.deleteTitle,
            description: t.deleteDescription,
            cancelLabel: t.cancel,
            onOpen: DataMessage.ClickedDelete(),
            onClose: DataMessage.ClickedCancel(),
            body: Form(h, {
              onEmit: () => DataMessage.SubmittedDelete(),
              view: (form) =>
                form.root(h.form.id("delete-account")).children(
                  textField(h, {
                    key: "password",
                    label: t.deletePassword,
                    type: "password",
                    autocomplete: "current-password",
                    value: Redacted.value(password.value),
                    check: password,
                    onUpdate: (value) => DataMessage.UpdatedPassword({ value: Redacted.make(value) })
                  })
                )
            }),
            confirm: Button(h, {
              element: h.button.class("button", "danger").attr("form", "delete-account"),
              props: { type: "submit", disabled: model.deleting, focusableWhenDisabled: true }
            }).children(t.deleteConfirm)
          }))
        )
      )
    )
  }
}).pipe(
  Component.provide(Layer.mergeAll(
    DeleteAccount.layer.pipe(Layer.provide(AuthClient.layer)),
    Layer.mergeAll(ImportFile.layer, GetSettings.layer, UpdateSettings.layer).pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))
  ))
)
