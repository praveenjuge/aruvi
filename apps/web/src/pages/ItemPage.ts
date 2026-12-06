import { type Folder, type Item, type ItemDetail, readingMinutes } from "@aruvi/api/domain/Item"
import { Layer, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Head, Router, UiSchema } from "effect/ui"
import { Html, HtmlKeyboard } from "effect/ui/html"
import { icon } from "../components/Icons.ts"
import { fileUrl, itemRow, itemTitle } from "../components/ItemViews.ts"
import { segmented } from "../components/Controls.ts"
import { markdownView } from "../components/MarkdownView.ts"
import { exactTime } from "../components/Time.ts"
import { AppRoute } from "../routes.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import { RestoreItems, TrashItems, UpdateItem } from "../services/Commands.ts"
import { GetItem, ListFolders, RelatedItems } from "../services/Library.ts"
import { strings } from "../strings.ts"

const t = strings.item

const ItemMessage = UiSchema.TaggedEnum({
  ClickedRename: {},
  UpdatedTitle: { value: Schema.String },
  SubmittedTitle: {},
  CancelledTitle: {},
  UpdatedNote: { value: Schema.String },
  ClickedSaveNote: {},
  ClickedDiscardNote: {},
  ClickedNoteTab: { tab: Schema.Literals(["write", "preview"]) },
  UpdatedTagInput: { value: Schema.String },
  SubmittedTag: {},
  ClickedRemoveTag: { name: Schema.String },
  ClickedKeepTag: { name: Schema.String },
  ChangedFolder: { folderId: Schema.String },
  ClickedArchive: { archived: Schema.Boolean },
  ClickedReadLater: { readLater: Schema.Boolean },
  ClickedTrash: {},
  ClickedRestore: {},
  SavedNote: { ok: Schema.Boolean }
})
type ItemMessage = typeof ItemMessage.Type

const ItemModel = Schema.Struct({
  title: Schema.NullOr(Schema.String),
  note: Schema.NullOr(Schema.String),
  noteTab: Schema.Literals(["write", "preview"]),
  tagInput: Schema.String
})
type Model = typeof ItemModel.Type


export const ItemPage = Html.component({
  name: "ItemPage",
  props: Schema.Struct({ id: Schema.String, edit: Schema.Boolean }),
  model: ItemModel,
  message: ItemMessage,
  queries: {
    item: { query: GetItem, args: ({ props }) => ({ id: props.id }) },
    folders: { query: ListFolders, args: () => ({}) },
    related: { query: RelatedItems, args: ({ props }) => ({ id: props.id }) }
  }
}).make({
  init: ($) => $.set({ title: null, note: null, noteTab: "write" as const, tagInput: "" }),
  // The navigation settles once the item is here, so the router announces its
  // title and focuses the editor when the page was opened to write.
  subscriptions: ({ queries }) => [AsyncResult.isInitial(queries.item) && Router.unsettled],
  update: ($, message) => {
    const item = AsyncResult.isSuccess($.queries.item) ? $.queries.item.value : undefined
    if (item === undefined) return $.model
    const id = item.id
    const save = (patch: Parameters<typeof UpdateItem.make>[0]["patch"]) =>
      UpdateItem.make({ id, patch, quiet: false }).pipe(Command.asNoop)
    return ItemMessage.match(message, {
      ClickedRename: () => $.evolve({ title: item.title }),
      UpdatedTitle: ({ value }) => $.evolve({ title: value }),
      SubmittedTitle: () =>
        $.model.title === null || $.model.title.trim() === item.title
          ? $.evolve({ title: null })
          : $.evolve({ title: null }).run(save({ title: $.model.title })),
      CancelledTitle: () => $.evolve({ title: null }),
      UpdatedNote: ({ value }) => $.evolve({ note: value }),
      ClickedSaveNote: () =>
        $.model.note === null || $.model.note === item.note
          ? $.evolve({ note: null })
          : $.run(
            UpdateItem.make({ id, patch: { note: $.model.note }, quiet: false }).pipe(
              Command.map((ok) => ItemMessage.SavedNote({ ok }))
            )
          ),
      SavedNote: ({ ok }) => ok ? $.evolve({ note: null }) : $.model,
      ClickedDiscardNote: () => $.evolve({ note: null }),
      ClickedNoteTab: ({ tab }) => $.evolve({ noteTab: tab }),
      UpdatedTagInput: ({ value }) => $.evolve({ tagInput: value }),
      SubmittedTag: () => {
        const names = $.model.tagInput.split(",").map((name) => name.trim().toLowerCase()).filter((name) => name !== "")
        if (names.length === 0) return $.model
        return $.evolve({ tagInput: "" }).run(save({ addTags: names }))
      },
      ClickedRemoveTag: ({ name }) =>
        $.run(save({ removeTags: [name] })),
      // Adding an AI tag as your own turns it into one of your tags.
      ClickedKeepTag: ({ name }) => $.run(save({ addTags: [name] })),
      ChangedFolder: ({ folderId }) => $.run(save({ folderId: folderId === "" ? null : folderId })),
      ClickedArchive: ({ archived }) => $.run(save({ archived })),
      ClickedReadLater: ({ readLater }) => $.run(save({ readLater })),
      ClickedTrash: () => $.run(TrashItems.make({ ids: [id] }).pipe(Command.asNoop)),
      ClickedRestore: () => $.run(RestoreItems.make({ ids: [id] }).pipe(Command.asNoop))
    })
  },
  head: ($) => [Head.title(AsyncResult.isSuccess($.queries.item) ? itemTitle($.queries.item.value) : t.loading)],
  view: (h, model) => {
    const folders = AsyncResult.isSuccess(h.queries.folders) ? h.queries.folders.value : []
    const related = AsyncResult.isSuccess(h.queries.related) ? h.queries.related.value : []
    return h.article.class("item-page").children(
      AsyncResult.match(h.queries.item, {
        onInitial: () => h.p.class("muted", "pad").attr("aria-busy", "true").children(strings.loading),
        onFailure: (failure) =>
          h.div.class("pad").children(
            h.h1(Option.exists(AsyncResult.error(failure), (error) => error.notFound) ? t.notFound : strings.errors.generic),
            h.a.attr("href", AppRoute.Library.href()).children(strings.notFound.back)
          ),
        onSuccess: ({ value }) => itemView(h, value, model, folders, related, h.props.edit)
      })
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(GetItem.layer, ListFolders.layer, RelatedItems.layer, UpdateItem.layer, TrashItems.layer, RestoreItems.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)

type H = Html.H<ItemMessage>

const itemView = (h: H, item: ItemDetail, model: Model, folders: ReadonlyArray<Folder>, related: ReadonlyArray<Item>, editing: boolean) => {
  const minutes = item.type === "link" ? readingMinutes(item.wordCount) : null
  return h.div.class("item-layout").children(
    h.nav.class("item-nav").children(
      h.a.class("button", "quiet", "small").attr("href", AppRoute.Library.href()).children(icon(h, "arrowLeft"), strings.library.everything)
    ),
    h.header.class("item-header").children(
      model.title === null
        ? h.div.class("title-row").children(
          h.h1.class("item-title").children(itemTitle(item)),
          h.button.class("icon-button").attrs({ type: "button", "aria-label": t.rename, title: t.rename })
            .on("click", ItemMessage.ClickedRename()).children(icon(h, "pencil"))
        )
        : h.form.class("title-form").on("submit", ItemMessage.SubmittedTitle()).children(
          h.label.class("visually-hidden").attr("for", "item-title").children(t.title),
          h.input.class("input", "title-input").id("item-title").attrs({ autofocus: "" }).value(model.title)
            .on("input", ({ value }) => ItemMessage.UpdatedTitle({ value }))
            .on("keydown", HtmlKeyboard.shortcuts([{ key: "Escape", message: ItemMessage.CancelledTitle(), whileTyping: true }])),
          h.button.class("button", "primary", "small").attr("type", "submit").children(t.save),
          h.button.class("button", "quiet", "small").attr("type", "button").on("click", ItemMessage.CancelledTitle()).children(t.cancel)
        ),
      (item.state === "archived" || minutes !== null) && h.p.class("meta").children(
        item.state === "archived" && h.span(t.archived),
        minutes !== null && h.span(t.minutesRead(minutes))
      ),
      item.state === "trashed" && item.trashedAt !== null && h.p.class("meta").children(t.inTrash(exactTime(item.trashedAt))),
      actions(h, item, folders)
    ),
    item.fetchStatus === "failed" && h.p.class("notice").attr("role", "status").children(`${t.fetchFailed} ${item.fetchError ?? ""}`),
    item.fetchStatus === "pending" && h.p.class("notice").attr("role", "status").children(t.fetching),
    item.type === "image" && item.file !== null && h.figure.class("image-viewer").children(
      h.a.attrs({ href: fileUrl(item.file.id), target: "_blank", rel: "noopener" }).children(
        h.img.attrs({ src: fileUrl(item.file.id), alt: item.title, decoding: "async" })
      )
    ),
    item.type === "pdf" && item.file !== null && h.section.class("pdf-viewer").attr("aria-label", t.pdfViewer).children(
      h.iframe.attrs({ src: fileUrl(item.file.id), title: item.title, loading: "lazy" })
    ),
    item.summary !== null && h.section.class("summary").attr("aria-label", t.summary).children(
      h.p(item.summary)
    ),
    tagsSection(h, item, model),
    noteSection(h, item, model, editing),
    item.type === "link" && item.content !== null && item.content !== "" && h.section.class("reader").attr("aria-label", t.reader).children(
      markdownView(h, item.content)
    ),
    relatedSection(h, related)
  )
}

/** Other items about the same thing, as library rows. Hidden when there are none. */
const relatedSection = (h: H, items: ReadonlyArray<Item>) =>
  items.length > 0 && h.section.class("related").attr("aria-labelledby", "related-heading").children(
    h.h2.id("related-heading").children(t.related),
    h.ul.class("item-list").children(items.map((item) => h.li.key(item.id).class("item").children(itemRow(h, item))))
  )

const actions = (h: H, item: ItemDetail, folders: ReadonlyArray<Folder>) =>
  h.div.class("item-actions").attrs({ role: "toolbar", "aria-label": t.actions }).children(
    item.url !== null && h.a.class("button", "small").attrs({ href: item.url, target: "_blank", rel: "noopener noreferrer" })
      .children(icon(h, "externalLink"), strings.library.openOriginal),
    item.file !== null && h.a.class("button", "small").attrs({ href: fileUrl(item.file.id), download: item.file.name ?? "" })
      .children(icon(h, "download"), t.download),
    item.state !== "trashed" && h.label.class("select-wrap").children(
      icon(h, "folder"),
      h.span.class("visually-hidden").children(t.folder),
      h.select.class("select", "small").value(item.folderId ?? "")
        .on("change", ({ value }) => ItemMessage.ChangedFolder({ folderId: value }))
        .children(
          h.option.attr("value", "").children(t.noFolder),
          folderOptions(folders, { filing: true }).map(({ folder, depth }) =>
            h.option.key(folder.id).attr("value", folder.id).children(`${"  ".repeat(depth)}${folder.name}`)
          )
        )
    ),
    item.state === "active" && h.button.class("button", "small").attr("type", "button")
      .on("click", ItemMessage.ClickedReadLater({ readLater: item.readLaterAt === null }))
      .children(icon(h, item.readLaterAt === null ? "later" : "bookCheck"), item.readLaterAt === null ? strings.library.readLater : strings.library.markRead),
    item.state === "active" && h.button.class("button", "small").attr("type", "button")
      .on("click", ItemMessage.ClickedArchive({ archived: true })).children(icon(h, "archive"), strings.library.archiveAction),
    item.state === "archived" && h.button.class("button", "small").attr("type", "button")
      .on("click", ItemMessage.ClickedArchive({ archived: false })).children(icon(h, "archiveRestore"), strings.library.unarchive),
    item.state === "trashed"
      ? h.button.class("button", "small").attr("type", "button").on("click", ItemMessage.ClickedRestore())
        .children(icon(h, "restore"), strings.library.restore)
      : h.button.class("button", "small", "danger").attr("type", "button").on("click", ItemMessage.ClickedTrash())
        .children(icon(h, "trash"), strings.library.trashAction)
  )

/** Where something saved from a folder's page goes: that folder, or no folder when it's a smart one. */
export const filingFolder = (folderId: string | null, folders: ReadonlyArray<Folder>) =>
  folders.some((folder) => folder.id === folderId && folder.query !== null) ? null : folderId

/**
 * Folders in tree order with their depth, for indented pickers. Pickers that
 * file things pass `filing`, which leaves out smart folders: nothing goes in them.
 */
export const folderOptions = (folders: ReadonlyArray<Folder>, options: { readonly filing?: boolean } = {}) => {
  const shown = options.filing === true ? folders.filter((folder) => folder.query === null) : folders
  const children = Map.groupBy(shown, (folder) => folder.parentId ?? "")
  const out: Array<{ folder: Folder; depth: number }> = []
  const walk = (parent: string, depth: number) => {
    for (const folder of children.get(parent) ?? []) {
      out.push({ folder, depth })
      walk(folder.id, depth + 1)
    }
  }
  walk("", 0)
  return out
}

/** Your tags and AI's in one row. AI's carry a sparkle and can be kept as yours. */
const tagsSection = (h: H, item: ItemDetail, model: Model) =>
  h.ul.class("tag-list", "editable").attr("aria-label", strings.library.tags).children(
    item.tags.map((tag) =>
      h.li.key(tag.name).class("tag", tag.addedBy === "ai" ? "tag-ai" : "tag-person").children(
        tag.addedBy === "ai" && icon(h, "sparkles"),
        h.a.attr("href", AppRoute.Library.href({ search: { q: `tag:${tag.name}` } })).children(tag.name),
        tag.addedBy === "ai" && h.button.class("tag-remove").attrs({ type: "button", "aria-label": t.keepTag(tag.name), title: t.keepTag(tag.name) })
          .on("click", ItemMessage.ClickedKeepTag({ name: tag.name })).children(icon(h, "check")),
        h.button.class("tag-remove").attrs({ type: "button", "aria-label": t.removeTag(tag.name) })
          .on("click", ItemMessage.ClickedRemoveTag({ name: tag.name })).children(icon(h, "x"))
      )
    ),
    h.li.class("tag-add").children(
      h.form.on("submit", ItemMessage.SubmittedTag()).children(
        h.label.class("visually-hidden").attr("for", "tag-input").children(t.addTag),
        h.input.class("input", "tag-input").id("tag-input").attrs({ placeholder: t.addTag, autocomplete: "off" })
          .value(model.tagInput).on("input", ({ value }) => ItemMessage.UpdatedTagInput({ value }))
      )
    )
  )

const noteSection = (h: H, item: ItemDetail, model: Model, editing: boolean) => {
  const text = model.note ?? item.note
  const dirty = model.note !== null && model.note !== item.note
  return h.section.class("note-section").attr("aria-label", t.note).children(
    h.div.class("section-head").children(
      segmented(h, {
        key: "note-tab",
        label: t.noteView,
        className: "narrow",
        value: model.noteTab,
        options: [{ value: "write", label: t.write }, { value: "preview", label: t.preview }],
        onPick: (tab) => tab === null ? undefined : ItemMessage.ClickedNoteTab({ tab })
      })
    ),
    h.div.class("note-editor", model.noteTab === "preview" ? "show-preview" : "show-write").children(
      h.div.class("note-write").children(
        h.label.class("visually-hidden").attr("for", "note-editor").children(t.note),
        h.textarea.class("textarea").id("note-editor").attrs({ placeholder: t.notePlaceholder, rows: "8", ...(editing ? { autofocus: "" } : {}) })
          .value(text)
          .on("input", ({ value }) => ItemMessage.UpdatedNote({ value }))
          .on("keydown", HtmlKeyboard.shortcuts([
            { key: "Enter", mod: true, message: ItemMessage.ClickedSaveNote(), whileTyping: true },
            { key: "s", mod: true, message: ItemMessage.ClickedSaveNote(), whileTyping: true }
          ]))
      ),
      h.div.class("note-preview").attr("aria-label", t.preview).children(
        text.trim() === "" ? h.p.class("muted").children(t.nothingYet) : markdownView(h, text)
      )
    ),
    dirty && h.div.class("note-actions").children(
      h.button.class("button", "primary", "small").attr("type", "button").on("click", ItemMessage.ClickedSaveNote()).children(t.saveNote),
      h.button.class("button", "quiet", "small").attr("type", "button").on("click", ItemMessage.ClickedDiscardNote()).children(t.discard)
    )
  )
}
