import type { Folder, ItemDetail } from "@aruvi/core/domain/Item"
import { Effect, Layer, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Head, UiSchema } from "effect/ui"
import { Html, HtmlKeyboard } from "effect/ui/html"
import { icon } from "../components/Icons.ts"
import { fileUrl, itemTitle, siteOf, typeIcon } from "../components/ItemViews.ts"
import { markdownView } from "../components/MarkdownView.ts"
import { exactTime, timeView } from "../components/Time.ts"
import { AppRoute } from "../routes.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import { RestoreItems, TrashItems, UpdateItem, UpdateItems } from "../services/Commands.ts"
import { GetItem, ListFolders } from "../services/Library.ts"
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
  ClickedTrash: {},
  ClickedRestore: {},
  SavedNote: { ok: Schema.Boolean }
})
type ItemMessage = typeof ItemMessage.Type

class FocusNote extends Command.Service<FocusNote>()("aruvi/FocusNote", {}) {
  static readonly layer = this.toLayer(() =>
    Effect.promise(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))).pipe(
      Effect.andThen(Effect.sync(() => document.getElementById("note-editor")?.focus()))
    )
  )
}

const ItemModel = Schema.Struct({
  title: Schema.NullOr(Schema.String),
  note: Schema.NullOr(Schema.String),
  noteTab: Schema.Literals(["write", "preview"]),
  tagInput: Schema.String
})
type Model = typeof ItemModel.Type

const personTags = (item: ItemDetail) => item.tags.filter((tag) => tag.addedBy === "person").map((tag) => tag.name)

export const ItemPage = Html.component({
  name: "ItemPage",
  props: Schema.Struct({ id: Schema.String, edit: Schema.Boolean }),
  model: ItemModel,
  message: ItemMessage,
  queries: {
    item: { query: GetItem, args: ({ props }) => ({ id: props.id }) },
    folders: { query: ListFolders, args: () => ({}) }
  }
}).make({
  init: ($) => {
    const step = $.set({ title: null, note: null, noteTab: "write" as const, tagInput: "" })
    return $.props.edit ? step.run(FocusNote.make()) : step
  },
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
        return $.evolve({ tagInput: "" }).run(save({ tags: [...new Set([...personTags(item), ...names])] }))
      },
      ClickedRemoveTag: ({ name }) =>
        $.run(UpdateItems.make({ ids: [id], patch: { removeTags: [name] } }).pipe(Command.asNoop)),
      // Adding an AI tag as your own turns it into one of your tags.
      ClickedKeepTag: ({ name }) => $.run(save({ tags: [...personTags(item), name] })),
      ChangedFolder: ({ folderId }) => $.run(save({ folderId: folderId === "" ? null : folderId })),
      ClickedArchive: ({ archived }) => $.run(save({ archived })),
      ClickedTrash: () => $.run(TrashItems.make({ ids: [id] }).pipe(Command.asNoop)),
      ClickedRestore: () => $.run(RestoreItems.make({ ids: [id] }).pipe(Command.asNoop))
    })
  },
  head: ($) => [Head.title(AsyncResult.isSuccess($.queries.item) ? itemTitle($.queries.item.value) : t.loading)],
  view: (h, model) => {
    const folders = AsyncResult.isSuccess(h.queries.folders) ? h.queries.folders.value : []
    return h.article.class("item-page").children(
      AsyncResult.match(h.queries.item, {
        onInitial: () => h.p.class("muted", "pad").attr("aria-busy", "true").children(strings.loading),
        onFailure: (failure) =>
          h.div.class("pad").children(
            h.h1(Option.exists(AsyncResult.error(failure), (error) => error.notFound) ? t.notFound : strings.errors.generic),
            h.a.attr("href", AppRoute.Library.href()).children(strings.notFound.back)
          ),
        onSuccess: ({ value }) => itemView(h, value, model, folders)
      })
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(GetItem.layer, ListFolders.layer, UpdateItem.layer, UpdateItems.layer, TrashItems.layer, RestoreItems.layer, FocusNote.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)

type H = Html.H<ItemMessage>

const itemView = (h: H, item: ItemDetail, model: Model, folders: ReadonlyArray<Folder>) => {
  const site = siteOf(item)
  return h.div.class("item-layout").children(
    h.nav.class("item-nav").children(
      h.a.class("button", "quiet", "small").attr("href", AppRoute.Library.href()).children(icon(h, "arrowLeft"), strings.library.everything)
    ),
    h.header.class("item-header").children(
      h.p.class("eyebrow").children(icon(h, typeIcon[item.type]), strings.library.types[item.type], site !== null && ` · ${site}`),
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
      h.p.class("meta").children(
        t.saved, " ", timeView(h, item.savedAt),
        item.wordCount !== null && item.wordCount > 0 && ` · ${t.words(item.wordCount)}`,
        item.state === "archived" && ` · ${t.archived}`,
        item.state === "trashed" && item.trashedAt !== null && ` · ${t.inTrash(exactTime(item.trashedAt))}`
      ),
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
    noteSection(h, item, model),
    item.type === "link" && item.content !== null && item.content !== "" && h.section.class("reader").attr("aria-label", t.reader).children(
      h.h2.class("section-title").children(t.reader),
      markdownView(h, item.content)
    )
  )
}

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
          folderOptions(folders).map(({ folder, depth }) =>
            h.option.key(folder.id).attr("value", folder.id).children(`${"  ".repeat(depth)}${folder.name}`)
          )
        )
    ),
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

/** Folders in tree order with their depth, for indented pickers. */
export const folderOptions = (folders: ReadonlyArray<Folder>) => {
  const children = Map.groupBy(folders, (folder) => folder.parentId ?? "")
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

const tagsSection = (h: H, item: ItemDetail, model: Model) => {
  const mine = item.tags.filter((tag) => tag.addedBy === "person")
  const ai = item.tags.filter((tag) => tag.addedBy === "ai")
  return h.section.class("tags-section").attr("aria-labelledby", "tags-title").children(
    h.h2.class("section-title").id("tags-title").children(strings.library.yourTags),
    h.ul.class("tag-list", "editable").children(
      mine.map((tag) =>
        h.li.key(tag.name).class("tag", "tag-person").children(
          h.a.attr("href", AppRoute.Library.href({ search: { q: `tag:${tag.name}` } })).children(tag.name),
          h.button.class("chip-remove").attrs({ type: "button", "aria-label": t.removeTag(tag.name) })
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
    ),
    ai.length > 0 && [
      h.h3.class("section-subtitle").children(icon(h, "sparkles"), strings.library.aiTags),
      h.ul.class("tag-list").children(
        ai.map((tag) =>
          h.li.key(tag.name).class("tag", "tag-ai").children(
            h.span(tag.name),
            h.button.class("chip-action").attrs({ type: "button", "aria-label": t.keepTag(tag.name), title: t.keepTag(tag.name) })
              .on("click", ItemMessage.ClickedKeepTag({ name: tag.name })).children(icon(h, "check")),
            h.button.class("chip-remove").attrs({ type: "button", "aria-label": t.removeTag(tag.name) })
              .on("click", ItemMessage.ClickedRemoveTag({ name: tag.name })).children(icon(h, "x"))
          )
        )
      )
    ]
  )
}

const noteSection = (h: H, item: ItemDetail, model: Model) => {
  const text = model.note ?? item.note
  const dirty = model.note !== null && model.note !== item.note
  return h.section.class("note-section").attr("aria-labelledby", "note-title").children(
    h.div.class("section-head").children(
      h.h2.class("section-title").id("note-title").children(item.type === "note" ? t.noteBody : t.note),
      h.div.class("segmented", "narrow").attrs({ role: "group", "aria-label": t.noteView }).children(
        h.button.class("tab").attrs({ type: "button", "aria-pressed": `${model.noteTab === "write"}` })
          .on("click", ItemMessage.ClickedNoteTab({ tab: "write" })).children(t.write),
        h.button.class("tab").attrs({ type: "button", "aria-pressed": `${model.noteTab === "preview"}` })
          .on("click", ItemMessage.ClickedNoteTab({ tab: "preview" })).children(t.preview)
      )
    ),
    h.div.class("note-editor", model.noteTab === "preview" ? "show-preview" : "show-write").children(
      h.div.class("note-write").children(
        h.label.class("visually-hidden").attr("for", "note-editor").children(t.note),
        h.textarea.class("textarea").id("note-editor").attrs({ placeholder: t.notePlaceholder, rows: "8" })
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
      h.button.class("button", "quiet", "small").attr("type", "button").on("click", ItemMessage.ClickedDiscardNote()).children(t.discard),
      h.span.class("hint").children(t.saveHint)
    )
  )
}
