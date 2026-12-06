import { looksLikeUrl } from "@aruvi/api/urls"
import { ByteSize, Effect, Layer, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Head, Subscription, UiSchema } from "effect/ui"
import { Html, HtmlKeyboard } from "effect/ui/html"
import { FileDrop, Input } from "effect/ui/kit"
import { appBar } from "../components/AppBar.ts"
import { FolderPicker } from "../components/Folders.ts"
import { icon } from "../components/Icons.ts"
import { itemRow } from "../components/ItemViews.ts"
import { keycaps, modKey } from "../components/Shortcuts.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import { SaveLink, SaveNote, UploadFiles } from "../services/Commands.ts"
import { GetItem } from "../services/Library.ts"
import { strings } from "../strings.ts"

const t = strings.add

const AddMessage = UiSchema.TaggedEnum({
  UpdatedText: { text: Schema.String },
  ChangedFolder: { folderId: Schema.NullOr(Schema.String) },
  UpdatedTags: { text: Schema.String },
  Submitted: {},
  PickedFiles: { files: Schema.Array(Schema.instanceOf(File)) },
  PastedLink: { url: Schema.String },
  SavedPastedLink: { id: Schema.NullOr(Schema.String) },
  RejectedFiles: { reason: Schema.String },
  SavedText: { id: Schema.NullOr(Schema.String) },
  SavedFiles: { ids: Schema.Array(Schema.String) }
})
type AddMessage = typeof AddMessage.Type

class Notify extends Command.Service<Notify>()("aruvi/AddNotify", { args: { message: Schema.String } }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const changes = yield* ChangeLog
    return ({ message }) => changes.notify(message, "error")
  }))
}

const isSavable = (file: File) => /^image\/|^application\/pdf$/.test(file.type)

const isEditable = (target: EventTarget | null) =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ||
  target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable)

/**
 * Images and PDFs pasted anywhere on the page, the text box included, and a
 * link pasted outside a field. Both get the page's folder and tags.
 */
const pasted = Subscription.make(
  "add-pasted",
  Stream.suspend(() => Stream.fromEventListener<ClipboardEvent>(document as unknown as Parameters<typeof Stream.fromEventListener>[0], "paste")).pipe(
    Stream.map((event): AddMessage | undefined => {
      const files = [...(event.clipboardData?.files ?? [])].filter(isSavable)
      if (files.length > 0) return AddMessage.PickedFiles({ files })
      if (isEditable(event.target)) return undefined
      const text = event.clipboardData?.getData("text/plain")?.trim() ?? ""
      return looksLikeUrl(text) ? AddMessage.PastedLink({ url: text }) : undefined
    }),
    Stream.filter((message): message is AddMessage => message !== undefined)
  )
)

/**
 * What the text box holds: links when every line is one, otherwise a note.
 * A note's title comes from its first line on the server.
 */
export const parseText = (text: string) => {
  const lines = text.split("\n").map((line) => line.trim()).filter((line) => line !== "")
  if (lines.length === 0) return { _tag: "Empty" as const }
  if (lines.every(looksLikeUrl)) return { _tag: "Links" as const, urls: [...new Set(lines)] }
  return { _tag: "Note" as const, note: text.trim() }
}

const parseTags = (text: string) => [...new Set(text.split(",").map((tag) => tag.trim()).filter((tag) => tag !== ""))]

/** An item saved from this page, kept fresh while AI and fetching fill it in. */
const SavedRow = Html.component({
  name: "SavedRow",
  props: Schema.Struct({ id: Schema.String }),
  model: Schema.Null,
  message: UiSchema.TaggedEnum({}),
  queries: { item: { query: GetItem, args: ({ props }) => ({ id: props.id }) } }
}).make({
  init: () => null,
  update: {},
  // An item that can't be read, such as one undone since, drops out of the list.
  view: (h) =>
    AsyncResult.match(h.queries.item, {
      onInitial: () => h.li.class("item").attr("aria-busy", "true"),
      onFailure: () => h.li.attr("hidden", ""),
      onSuccess: ({ value }) => h.li.class("item").children(itemRow(h, value))
    })
}).pipe(Component.provide(GetItem.layer.pipe(Layer.provide(ApiClient.layer))))

/**
 * One place to save anything: paste links or write a note, and drop, paste
 * or choose images and PDFs. Files save as soon as they arrive; everything
 * lands in the folder and with the tags picked here.
 */
export const AddPage = Html.component({
  name: "AddPage",
  model: Schema.Struct({
    text: Schema.String,
    folderId: Schema.NullOr(Schema.String),
    tags: Schema.String,
    /** Saves still running for the text box. */
    pending: Schema.Finite,
    /** Whether one of them failed, so the text stays for another try. */
    failed: Schema.Boolean,
    /** The text those saves came from. Edits made since then are kept. */
    submitted: Schema.String,
    /** Batches of files still uploading. */
    uploading: Schema.Finite,
    /** Items saved here, newest first. */
    saved: Schema.Array(Schema.String)
  }),
  message: AddMessage
}).make({
  init: () => ({ text: "", folderId: null, tags: "", pending: 0, failed: false, submitted: "", uploading: 0, saved: [] }),
  update: {
    UpdatedText: ($, { text }) => $.evolve({ text }),
    ChangedFolder: ($, { folderId }) => $.evolve({ folderId }),
    UpdatedTags: ($, { text }) => $.evolve({ tags: text }),
    Submitted: ($) => {
      if ($.model.pending > 0) return $.model
      const content = parseText($.model.text)
      const folderId = $.model.folderId
      const tags = parseTags($.model.tags)
      const saved = (id: string | null) => AddMessage.SavedText({ id })
      switch (content._tag) {
        case "Empty":
          return $.model
        case "Note":
          return $.evolve({ pending: 1, failed: false, submitted: $.model.text }).run(
            SaveNote.make({ title: "", note: content.note, folderId, tags }).pipe(Command.map(saved))
          )
        case "Links":
          return $.evolve({ pending: content.urls.length, failed: false, submitted: $.model.text }).run(
            ...content.urls.map((url) => SaveLink.make({ url, folderId, tags }).pipe(Command.map(saved)))
          )
      }
    },
    PastedLink: ($, { url }) =>
      $.run(
        SaveLink.make({ url, folderId: $.model.folderId, tags: parseTags($.model.tags) }).pipe(
          Command.map((id) => AddMessage.SavedPastedLink({ id }))
        )
      ),
    SavedPastedLink: ($, { id }) =>
      id === null ? $.model : $.evolve({ saved: (saved) => [id, ...saved.filter((x) => x !== id)] }),
    SavedText: ($, { id }) => {
      const pending = Math.max($.model.pending - 1, 0)
      const failed = $.model.failed || id === null
      return $.evolve({
        pending,
        failed,
        text: (text) => pending === 0 && !failed && text === $.model.submitted ? "" : text,
        saved: (saved) => id === null ? saved : [id, ...saved.filter((x) => x !== id)]
      })
    },
    PickedFiles: ($, { files }) =>
      $.evolve({ uploading: (n) => n + 1 }).run(
        UploadFiles.make({ files, folderId: $.model.folderId, tags: parseTags($.model.tags) }).pipe(
          Command.map((ids) => AddMessage.SavedFiles({ ids }))
        )
      ),
    SavedFiles: ($, { ids }) =>
      $.evolve({
        uploading: (n) => Math.max(n - 1, 0),
        saved: (saved) => [...[...ids].reverse(), ...saved.filter((x) => !ids.includes(x))]
      }),
    RejectedFiles: ($, { reason }) => $.run(Notify.make({ message: strings.upload.rejected[reason] ?? strings.errors.generic }))
  },
  subscriptions: () => [pasted],
  head: () => [Head.title(t.title)],
  view: (h, model) => {
    const saving = model.pending > 0
    const uploading = model.uploading > 0
    return h.div.class("screen").children(appBar(h, { title: t.title, titleId: "add-title" }), h.section.class("page", "add-page").attr("aria-labelledby", "add-title").children(
      FileDrop(h, {
        props: { accept: ["image/*", "application/pdf"], multiple: true, maxSize: ByteSize.mebibytes(50) },
        onEmit: {
          Picked: ({ files }) => AddMessage.PickedFiles({ files }),
          Rejected: ({ reason }) => AddMessage.RejectedFiles({ reason })
        },
        view: (drop) =>
          drop.root(h.form.class("composer").attr("aria-busy", `${saving || uploading}`)).on("submit", AddMessage.Submitted()).children(
            h.label.class("visually-hidden").attr("for", "add-text").children(t.textLabel),
            h.textarea.class("composer-text").id("add-text")
              .attrs({ placeholder: t.textPlaceholder, rows: "6", autofocus: "", "aria-describedby": "add-text-hint" })
              .value(model.text)
              .on("input", ({ value }) => AddMessage.UpdatedText({ text: value }))
              .on("keydown", HtmlKeyboard.shortcuts([{ key: "Enter", mod: true, message: AddMessage.Submitted(), whileTyping: true }])),
            h.div.class("composer-bar").children(
              drop.trigger(h.button.class("button", "quiet", "small").attr("type", "button"))
                .children(icon(h, uploading ? "loader" : "paperclip"), t.choose),
              FolderPicker(h, {
                props: { value: model.folderId, label: t.folder },
                onEmit: { Picked: ({ folderId }) => AddMessage.ChangedFolder({ folderId }) }
              }),
              h.label.class("composer-tags").children(
                icon(h, "hash"),
                h.span.class("visually-hidden").children(t.tags),
                Input(h, {
                  element: h.input.id("add-tags").attrs({ type: "text", placeholder: t.tagsPlaceholder, autocomplete: "off" }),
                  props: { value: model.tags },
                  onUpdate: ({ value }) => AddMessage.UpdatedTags({ text: value })
                })
              ),
              h.span.class("composer-send").children(
                keycaps(h, { keys: [modKey, "↵"] }),
                h.button.class("button", "primary", "small").attrs({ type: "submit", "aria-keyshortcuts": "Meta+Enter Control+Enter" })
                  .disabled(saving || parseText(model.text)._tag === "Empty").children(saving ? t.saving : t.save)
              )
            )
          )
      }),
      h.p.class("composer-hint").id("add-text-hint").children(t.textHint),
      model.saved.length > 0 && h.section.class("stack").attr("aria-labelledby", "add-saved").children(
        h.h2.class("subhead").id("add-saved").children(t.saved),
        h.ul.class("item-list").children(model.saved.map((id) => SavedRow(h, { key: id, props: { id } })))
      )
    ))
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(SaveLink.layer, SaveNote.layer, UploadFiles.layer, Notify.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)
