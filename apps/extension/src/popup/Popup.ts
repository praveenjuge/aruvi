import { Folder, folderPaths, Item, TagSummary } from "@aruvi/api/domain/Item"
import { InstanceUrl } from "@aruvi/api/urls"
import { Effect, Layer, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Query, Subscription, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Aruvi, isSaveable } from "../Aruvi.ts"
import { Connection, type ConnectionState } from "../Connection.ts"
import { BackgroundReply } from "../Messages.ts"
import { clearBadge } from "../Badge.ts"
import { bookmarksFile } from "../Bookmarks.ts"
import { savePage } from "../Saves.ts"
import { strings } from "../strings.ts"
import { WebExtension } from "../WebExtension.ts"
import { icon } from "./Icons.ts"
import logoUrl from "../../../web/src/favicon.svg"

const t = strings

/** Who the extension is signed in as, without the tokens. */
const Account = Schema.Struct({ url: Schema.String, email: Schema.String })
type Account = typeof Account.Type

/** What the popup shows. */
const Screen = Schema.Union([
  Schema.TaggedStruct("Loading", {}),
  Schema.TaggedStruct("Connect", { address: Schema.String, error: Schema.NullOr(Schema.String) }),
  Schema.TaggedStruct("Waiting", { url: Schema.String, userCode: Schema.String }),
  Schema.TaggedStruct("CantSave", {}),
  Schema.TaggedStruct("Saving", {}),
  Schema.TaggedStruct("Saved", {
    item: Item,
    merged: Schema.Boolean,
    activityId: Schema.NullOr(Schema.String),
    undone: Schema.Boolean
  }),
  Schema.TaggedStruct("Importing", {}),
  Schema.TaggedStruct("Imported", { summary: Schema.String, activityId: Schema.NullOr(Schema.String), undone: Schema.Boolean }),
  Schema.TaggedStruct("Failed", { message: Schema.String })
])
type Screen = typeof Screen.Type

const PopupMessage = UiSchema.TaggedEnum({
  ShowedConnect: { address: Schema.String, notice: Schema.NullOr(Schema.String) },
  ShowedWaiting: { url: Schema.String, userCode: Schema.String },
  FoundNothingToSave: { account: Account },
  StartedSave: { account: Account },
  SucceededSave: { item: Item, merged: Schema.Boolean, activityId: Schema.NullOr(Schema.String) },
  FailedSave: { message: Schema.String },
  UpdatedAddress: { value: Schema.String },
  SubmittedAddress: {},
  FailedConnect: { message: Schema.String },
  ClickedCancel: {},
  ClickedUndo: {},
  SucceededUndo: {},
  ClickedSaveAgain: {},
  PickedFolder: { folderId: Schema.String },
  UpdatedTagInput: { value: Schema.String },
  SubmittedTag: {},
  ClickedRemoveTag: { name: Schema.String },
  UpdatedNote: { value: Schema.String },
  ClickedSaveNote: {},
  SucceededUpdate: { item: Item, sentNote: Schema.NullOr(Schema.String) },
  ClickedDisconnect: {},
  ClickedImport: {},
  SucceededImport: { summary: Schema.String, activityId: Schema.NullOr(Schema.String) },
  ChangedConnection: { connection: Schema.String }
})
type PopupMessage = typeof PopupMessage.Type

const fromState = (state: ConnectionState): PopupMessage | undefined => {
  switch (state._tag) {
    case "Disconnected":
      return PopupMessage.ShowedConnect({ address: state.lastUrl ?? "", notice: state.notice ?? null })
    case "Connecting":
      return PopupMessage.ShowedWaiting({ url: state.url, userCode: state.userCode })
    case "Connected":
      return undefined
  }
}

/** Reads the sign-in and the tab, and saves the tab when it can. */
class Start extends Command.Service<Start>()("aruvi/extension/Start", { args: {}, success: PopupMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const connection = yield* Connection
    const browser = yield* WebExtension
    const aruvi = yield* Aruvi
    return () =>
      Effect.gen(function*() {
        const state = yield* connection.state
        if (state._tag !== "Connected") return fromState(state)!
        const account = { url: state.url, email: state.email }
        const tab = yield* browser.tabs.active.pipe(Effect.orElseSucceed(() => undefined))
        if (!isSaveable(tab?.url)) return PopupMessage.FoundNothingToSave({ account })
        return PopupMessage.StartedSave({ account })
      }).pipe(Effect.provideService(Aruvi, aruvi))
  }))
}

/** Saves the tab the popup was opened on. */
class SaveTab extends Command.Service<SaveTab>()("aruvi/extension/SaveTab", { args: {}, success: PopupMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const browser = yield* WebExtension
    const aruvi = yield* Aruvi
    return () =>
      browser.tabs.active.pipe(
        Effect.orElseSucceed(() => undefined),
        Effect.flatMap((tab) =>
          browser.pageHtml(tab?.id).pipe(
            Effect.flatMap((html) => savePage({ url: tab?.url ?? "", title: tab?.title, html })),
            // The popup says how it went; the button just drops an old `!`.
            Effect.tap(() => clearBadge(tab?.id).pipe(Effect.provideService(WebExtension, browser)))
          )),
        Effect.match({
          onSuccess: ({ item, merged, change }) => PopupMessage.SucceededSave({ item, merged, activityId: change.activityId }),
          onFailure: (error) => error.signedOut ? PopupMessage.ShowedConnect({ address: "", notice: error.message }) : PopupMessage.FailedSave({ message: error.message })
        }),
        Effect.provideService(Aruvi, aruvi)
      )
  }))
}

/** Asks the background to start the sign-in; it opens the approve tab and waits there. */
class Connect extends Command.Service<Connect>()("aruvi/extension/Connect", { args: { address: Schema.String }, success: PopupMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const browser = yield* WebExtension
    const connection = yield* Connection
    return ({ address }) =>
      Effect.gen(function*() {
        const url = yield* Schema.decodeEffect(InstanceUrl)(address.trim()).pipe(Effect.mapError(() => t.errors.badAddress))
        const tab = yield* browser.tabs.active.pipe(Effect.orElseSucceed(() => undefined))
        const returnTab = tab?.id !== undefined && isSaveable(tab.url)
          ? { id: tab.id, windowId: tab.windowId ?? null, url: tab.url, title: tab.title ?? "" }
          : null
        const reply = yield* browser.send({ _tag: "Connect", url, returnTab }).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(BackgroundReply)),
          Effect.mapError(() => t.errors.unknown)
        )
        if (reply.error !== null) return yield* Effect.fail(reply.error)
        // Chromium closes the popup as the approve tab opens; Firefox keeps it, showing the code to check.
        return fromState(yield* connection.state) ?? PopupMessage.ChangedConnection({ connection: "Connected" })
      }).pipe(Effect.catch((message) => Effect.succeed(PopupMessage.FailedConnect({ message }))))
  }))
}

class CancelConnect extends Command.Service<CancelConnect>()("aruvi/extension/CancelConnect", { args: {}, success: PopupMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const browser = yield* WebExtension
    const connection = yield* Connection
    return () =>
      browser.send({ _tag: "CancelConnect" }).pipe(
        Effect.ignore,
        Effect.andThen(connection.state),
        Effect.map((state) => fromState(state) ?? PopupMessage.ShowedConnect({ address: "", notice: null }))
      )
  }))
}

class Disconnect extends Command.Service<Disconnect>()("aruvi/extension/Disconnect", { args: {}, success: PopupMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const connection = yield* Connection
    return () =>
      connection.disconnect.pipe(
        Effect.andThen(connection.state),
        Effect.map((state) => fromState(state) ?? PopupMessage.ShowedConnect({ address: "", notice: null }))
      )
  }))
}

/**
 * Imports this browser's bookmarks, folders and all, as one change in Aruvi.
 * They're written as a bookmarks file and sent to the same import as a file
 * exported by hand.
 */
class ImportBookmarks extends Command.Service<ImportBookmarks>()("aruvi/extension/ImportBookmarks", { args: {}, success: PopupMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const browser = yield* WebExtension
    const aruvi = yield* Aruvi
    return () =>
      Effect.gen(function*() {
        const tree = yield* browser.bookmarks.pipe(Effect.mapError(() => t.imports.denied))
        if (tree === undefined) return PopupMessage.FailedSave({ message: t.imports.denied })
        const { html, links } = bookmarksFile(tree)
        if (links === 0) return PopupMessage.FailedSave({ message: t.imports.none })
        const form = new FormData()
        form.append("file", new Blob([html], { type: "text/html" }), "bookmarks.html")
        const result = yield* aruvi.call((client) => client.items.import({ payload: form })).pipe(Effect.mapError((error) => error.message))
        return PopupMessage.SucceededImport({ summary: result.change.summary, activityId: result.change.activityId })
      }).pipe(Effect.catch((message) => Effect.succeed(PopupMessage.FailedSave({ message }))))
  }))
}

/** Takes the save back, through the activity log like every change in Aruvi. */
class Undo extends Command.Service<Undo>()("aruvi/extension/Undo", { args: { activityId: Schema.String }, success: PopupMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const aruvi = yield* Aruvi
    return ({ activityId }) =>
      aruvi.call((client) => client.activity.undo({ params: { id: activityId }, query: {} })).pipe(
        Effect.match({ onSuccess: () => PopupMessage.SucceededUndo(), onFailure: (error) => PopupMessage.FailedSave({ message: error.message }) })
      )
  }))
}

/** Files, tags or notes the saved item. Each is its own change, undoable in Aruvi. */
class UpdateItem extends Command.Service<UpdateItem>()("aruvi/extension/UpdateItem", {
  args: {
    id: Schema.String,
    folderId: Schema.optionalKey(Schema.NullOr(Schema.String)),
    addTags: Schema.optional(Schema.Array(Schema.String)),
    removeTags: Schema.optional(Schema.Array(Schema.String)),
    note: Schema.optional(Schema.String)
  },
  success: PopupMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const aruvi = yield* Aruvi
    return ({ id, ...patch }) =>
      aruvi.call((client) => client.items.update({ params: { id }, payload: patch })).pipe(
        Effect.match({
          onSuccess: ({ item }) => PopupMessage.SucceededUpdate({ item, sentNote: patch.note ?? null }),
          onFailure: (error) => PopupMessage.FailedSave({ message: error.message })
        })
      )
  }))
}

class ListFolders extends Query.Service<ListFolders>()("aruvi/extension/ListFolders", {
  success: Schema.Array(Folder),
  staleTime: "1 minute"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const aruvi = yield* Aruvi
    return () => aruvi.call((client) => client.folders.list()).pipe(Effect.orElseSucceed(() => []))
  }))
}

class ListTags extends Query.Service<ListTags>()("aruvi/extension/ListTags", {
  success: Schema.Array(TagSummary),
  staleTime: "1 minute"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const aruvi = yield* Aruvi
    return () => aruvi.call((client) => client.tags.list()).pipe(Effect.orElseSucceed(() => []))
  }))
}

interface ItemPatch {
  readonly folderId?: string | null
  readonly addTags?: ReadonlyArray<string>
  readonly removeTags?: ReadonlyArray<string>
  readonly note?: string
}

const cleanTags = (input: string) => input.split(",").map((name) => name.trim().toLowerCase()).filter((name) => name !== "")

const hostOf = (url: string) => URL.parse(url)?.host ?? url

const savedTitle = (screen: Extract<Screen, { _tag: "Saved" }>) =>
  screen.undone ? (screen.merged ? t.saved.undoneAgain : t.saved.undone) : screen.merged ? t.saved.savedAgain : t.saved.saved

const PopupNoDeps = Html.component({
  name: "Popup",
  props: Schema.Struct({}),
  model: Schema.Struct({
    screen: Screen,
    account: Schema.NullOr(Account),
    tagInput: Schema.String,
    /** The note as typed, or `null` while it matches the saved note. */
    note: Schema.NullOr(Schema.String),
    noteSaved: Schema.Boolean
  }),
  message: PopupMessage,
  queries: {
    folders: { query: ListFolders, args: ({ model }) => model.screen._tag === "Saved" ? {} : undefined },
    tags: { query: ListTags, args: ({ model }) => model.screen._tag === "Saved" ? {} : undefined }
  }
}).make({
  init: ($) => $.set({ screen: { _tag: "Loading" }, account: null, tagInput: "", note: null, noteSaved: false }).run(Start.make({})),
  update: ($, message) => {
    const screen = $.model.screen
    const saved = screen._tag === "Saved" ? screen : undefined
    const update = (patch: ItemPatch) =>
      saved === undefined ? $.model : $.run(UpdateItem.make({ id: saved.item.id, ...patch }))
    return PopupMessage.match(message, {
      ShowedConnect: ({ address, notice }) =>
        $.evolve({ screen: { _tag: "Connect", address: address === "" && $.model.account !== null ? $.model.account.url : address, error: notice }, account: null }),
      ShowedWaiting: ({ url, userCode }) => $.evolve({ screen: { _tag: "Waiting", url, userCode } }),
      FoundNothingToSave: ({ account }) => $.evolve({ screen: { _tag: "CantSave" }, account }),
      StartedSave: ({ account }) => $.evolve({ screen: { _tag: "Saving" }, account }).run(SaveTab.make({})),
      SucceededSave: ({ item, merged, activityId }) =>
        $.evolve({ screen: { _tag: "Saved", item, merged, activityId, undone: false }, note: null, noteSaved: false }),
      FailedSave: ({ message }) => $.evolve({ screen: { _tag: "Failed", message } }),
      UpdatedAddress: ({ value }) => screen._tag === "Connect" ? $.evolve({ screen: { ...screen, address: value } }) : $.model,
      SubmittedAddress: () =>
        screen._tag === "Connect" && screen.address.trim() !== ""
          ? $.evolve({ screen: { ...screen, error: null } }).run(Connect.make({ address: screen.address }))
          : $.model,
      FailedConnect: ({ message }) => screen._tag === "Connect" ? $.evolve({ screen: { ...screen, error: message } }) : $.model,
      ClickedCancel: () => $.run(CancelConnect.make({})),
      ClickedUndo: () => {
        const screen = $.model.screen
        const activityId = screen._tag === "Saved" || screen._tag === "Imported" ? screen.activityId : null
        return activityId !== null ? $.run(Undo.make({ activityId })) : $.model
      },
      SucceededUndo: () => {
        const screen = $.model.screen
        return screen._tag === "Saved" || screen._tag === "Imported" ? $.evolve({ screen: { ...screen, undone: true } }) : $.model
      },
      ClickedSaveAgain: () => $.evolve({ screen: { _tag: "Saving" } }).run(SaveTab.make({})),
      PickedFolder: ({ folderId }) => update({ folderId: folderId === "" ? null : folderId }),
      UpdatedTagInput: ({ value }) =>
        // A comma ends a tag, as in the app.
        value.endsWith(",") && cleanTags(value).length > 0
          ? $.evolve({ tagInput: "" }).pipe((next) => saved === undefined ? next : next.run(UpdateItem.make({ id: saved.item.id, addTags: cleanTags(value) })))
          : $.evolve({ tagInput: value }),
      SubmittedTag: () => {
        const names = cleanTags($.model.tagInput)
        if (names.length === 0 || saved === undefined) return $.model
        return $.evolve({ tagInput: "" }).run(UpdateItem.make({ id: saved.item.id, addTags: names }))
      },
      ClickedRemoveTag: ({ name }) => update({ removeTags: [name] }),
      UpdatedNote: ({ value }) => $.evolve({ note: value, noteSaved: false }),
      ClickedSaveNote: () => $.model.note === null ? $.model : update({ note: $.model.note }),
      SucceededUpdate: ({ item, sentNote }) =>
        saved === undefined ? $.model : $.evolve({
          screen: { ...saved, item },
          // Typing went on while it saved: keep the newer draft.
          ...(sentNote !== null && $.model.note === sentNote ? { note: null, noteSaved: true } : {})
        }),
      ClickedDisconnect: () => $.run(Disconnect.make({})),
      ClickedImport: () => $.evolve({ screen: { _tag: "Importing" } }).run(ImportBookmarks.make({})),
      SucceededImport: ({ summary, activityId }) => $.evolve({ screen: { _tag: "Imported", summary, activityId, undone: false } }),
      // The sign-in finished or ended in another part of the extension: start over.
      ChangedConnection: () => $.set({ screen: { _tag: "Loading" }, account: null, tagInput: "", note: null, noteSaved: false }).run(Start.make({}))
    })
  },
  subscriptions: ({ model }) => [
    (model.screen._tag === "Waiting" || model.screen._tag === "Connect") &&
    Subscription.make("connection", model.screen._tag, () =>
      Stream.unwrap(Effect.map(Effect.service(Connection), (connection) => connection.changes)).pipe(
        Stream.filter((state) => state._tag !== "Connecting"),
        Stream.map((state) => PopupMessage.ChangedConnection({ connection: state._tag }))
      ))
  ],
  view: (h, model) => {
    const screen = model.screen
    const busy = h.isRunning(Start) || h.isRunning(SaveTab)

    const header = (title: string, done = false, action: unknown = null) =>
      h.header.class("popup-header").children(
        h.img.class("popup-logo").attrs({ src: logoUrl, alt: "", width: "20", height: "20" }),
        h.h1.class("popup-title").children(done && icon(h, "check", "icon status-icon"), title),
        action as never
      )

    const footer = () =>
      model.account !== null && h.footer.class("popup-footer").children(
        h.span.class("popup-account").attr("title", t.account.signedInAs(model.account.email, hostOf(model.account.url)))
          .children(model.account.email || hostOf(model.account.url)),
        h.div.class("popup-footer-actions").children(
          h.button.class("button", "quiet", "small").attr("type", "button").disabled(h.isRunning(ImportBookmarks))
            .on("click", PopupMessage.ClickedImport()).children(t.imports.button),
          h.button.class("button", "quiet", "small").attr("type", "button").disabled(h.isRunning(Disconnect))
            .on("click", PopupMessage.ClickedDisconnect()).children(t.account.disconnect)
        )
      )

    switch (screen._tag) {
      case "Loading":
      case "Saving":
        return h.main.class("popup").attr("aria-busy", "true").children(header(t.saved.saving), footer())
      case "Importing":
        return h.main.class("popup").attr("aria-busy", "true").children(header(t.imports.importing))
      case "Imported": {
        const undo = screen.activityId !== null && !screen.undone &&
          h.button.class("button", "quiet", "small").attr("type", "button").disabled(h.isRunning(Undo))
            .on("click", PopupMessage.ClickedUndo()).children(icon(h, "undo"), t.saved.undo)
        return h.main.class("popup").children(
          header(screen.undone ? t.imports.undone : t.imports.title, !screen.undone, undo),
          !screen.undone && h.p.class("popup-hint").attr("role", "status").children(screen.summary),
          footer()
        )
      }
      case "Connect":
        return h.main.class("popup").children(
          header(t.connect.title),
          h.p.class("popup-hint").children(t.connect.hint),
          h.form.class("popup-form").on("submit", PopupMessage.SubmittedAddress()).children(
            h.div.class("field").children(
              h.label.attr("for", "address").children(t.connect.address),
              h.input.class("input").id("address").attrs({
                type: "text",
                inputmode: "url",
                autocomplete: "url",
                spellcheck: "false",
                placeholder: t.connect.placeholder,
                autofocus: "",
                ...(screen.error === null ? {} : { "aria-invalid": "true", "data-invalid": "" })
              }).value(screen.address).on("input", ({ value }) => PopupMessage.UpdatedAddress({ value }))
            ),
            screen.error !== null && h.p.class("field-error").attr("role", "alert").children(screen.error),
            h.button.class("button", "primary", "block").attr("type", "submit").disabled(h.isRunning(Connect)).children(t.connect.button)
          )
        )
      case "Waiting":
        return h.main.class("popup").children(
          header(t.connect.waitingTitle),
          screen.userCode !== "" && h.p.class("popup-code").children(screen.userCode),
          h.p.class("popup-hint").children(t.connect.waiting(screen.userCode)),
          h.div.class("popup-actions").children(
            h.button.class("button", "small").attr("type", "button").on("click", PopupMessage.ClickedCancel()).children(t.connect.cancel)
          )
        )
      case "CantSave":
        return h.main.class("popup").children(
          header(t.appName),
          h.div.class("popup-empty").children(
            icon(h, "fileX", "icon empty-icon"),
            h.p.class("popup-empty-title").children(t.cantSave.title),
            h.p.class("popup-hint").children(t.cantSave.hint)
          ),
          footer()
        )
      case "Failed":
        return h.main.class("popup").children(
          header(t.errors.title),
          h.p.class("notice", "error").attr("role", "alert").children(screen.message),
          h.div.class("popup-actions").children(
            h.button.class("button", "small").attr("type", "button").disabled(busy).on("click", PopupMessage.ClickedSaveAgain()).children(t.errors.retry)
          ),
          footer()
        )
      case "Saved": {
        const { item } = screen
        const folders = AsyncResult.getOrElse(h.queries.folders, () => [])
        const paths = folderPaths(folders)
        const filable = folders.filter((folder) => folder.query === null)
          .map((folder) => ({ id: folder.id, path: (paths.get(folder.id) ?? [folder.name]).join(" / ") }))
          .sort((a, b) => a.path.localeCompare(b.path))
        const own = new Set(item.tags.map((tag) => tag.name))
        const suggestions = AsyncResult.getOrElse(h.queries.tags, () => []).filter((tag) => !own.has(tag.name))
        const note = model.note ?? item.note
        const undo = screen.activityId !== null && !screen.undone &&
          h.button.class("button", "quiet", "small").attr("type", "button").disabled(h.isRunning(Undo))
            .on("click", PopupMessage.ClickedUndo()).children(icon(h, "undo"), t.saved.undo)
        const again = screen.undone &&
          h.button.class("button", "small").attr("type", "button").disabled(busy)
            .on("click", PopupMessage.ClickedSaveAgain()).children(t.saved.saveAgain)
        return h.main.class("popup").children(
          header(savedTitle(screen), !screen.undone, undo || again),
          h.div.class("popup-page").children(
            h.p.class("popup-page-title").children(item.title || item.url || ""),
            item.url !== null && h.p.class("popup-page-host").children(item.siteName ?? hostOf(item.url))
          ),
          !screen.undone && h.div.class("popup-fields").children(
            h.div.class("field").children(
              h.label.attr("for", "folder").children(t.saved.folder),
              h.select.class("input").id("folder").on("change", ({ value }) => PopupMessage.PickedFolder({ folderId: value })).children(
                h.option.attr("value", "").attrs(item.folderId === null ? { selected: "" } : {}).children(t.saved.noFolder),
                filable.map((folder) =>
                  h.option.key(folder.id).attr("value", folder.id).attrs(item.folderId === folder.id ? { selected: "" } : {}).children(folder.path)
                )
              )
            ),
            h.div.class("field").children(
              h.label.attr("for", "tag-input").children(t.saved.tags),
              h.div.class("popup-tags").children(
                h.ul.class("tag-list").attr("aria-label", t.saved.tags).children(
                  item.tags.map((tag) =>
                    h.li.key(tag.name).class("tag", tag.addedBy === "ai" ? "tag-ai" : "tag-person").children(
                      tag.name,
                      h.button.class("tag-remove").attrs({ type: "button", "aria-label": t.saved.removeTag(tag.name) })
                        .on("click", PopupMessage.ClickedRemoveTag({ name: tag.name })).children(icon(h, "x"))
                    )
                  )
                ),
                h.form.class("popup-tag-form").on("submit", PopupMessage.SubmittedTag()).children(
                  h.input.class("input").id("tag-input").attrs({ type: "text", list: "tag-suggestions", placeholder: t.saved.addTag, autocomplete: "off", spellcheck: "false" })
                    .value(model.tagInput).on("input", ({ value }) => PopupMessage.UpdatedTagInput({ value })),
                  h.datalist.id("tag-suggestions").children(
                    suggestions.map((tag) => h.option.key(tag.name).attr("value", tag.name))
                  )
                )
              )
            ),
            h.div.class("field").children(
              h.label.attr("for", "note").children(t.saved.note),
              h.textarea.class("textarea", "popup-note").id("note").attrs({ rows: "3", placeholder: t.saved.notePlaceholder })
                .value(note).on("input", ({ value }) => PopupMessage.UpdatedNote({ value })),
              (model.note !== null && model.note !== item.note)
                ? h.div.class("popup-note-actions").children(
                  h.button.class("button", "primary", "small").attr("type", "button").disabled(h.isRunning(UpdateItem))
                    .on("click", PopupMessage.ClickedSaveNote()).children(t.saved.saveNote)
                )
                : model.noteSaved && h.p.class("field-hint").attr("role", "status").children(t.saved.noteSaved)
            )
          ),
          model.account !== null && !(screen.undone && !screen.merged) && h.a.class("popup-open").attrs({
            href: `${model.account.url}/items/${encodeURIComponent(item.id)}`,
            target: "_blank",
            rel: "noopener"
          }).children(t.saved.open, icon(h, "externalLink")),
          footer()
        )
      }
    }
  }
})

export const Popup = PopupNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      Start.layer,
      SaveTab.layer,
      Connect.layer,
      CancelConnect.layer,
      Disconnect.layer,
      Undo.layer,
      ImportBookmarks.layer,
      UpdateItem.layer,
      ListFolders.layer,
      ListTags.layer
    )
  )
)
