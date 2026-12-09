import { Item, type ItemDetail, type LinkedItem, readingMinutes } from "@aruvi/api/domain/Item"
import { ByteSize, Layer, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Head, Mount, Router, UiSchema } from "effect/ui"
import { Html, HtmlKeyboard, HtmlSubscription } from "effect/ui/html"
import { Button, Dialog, FileDrop, Input } from "effect/ui/kit"
import { appBar } from "../components/AppBar.ts"
import { icon, type IconName } from "../components/Icons.ts"
import { coverOf, favicon, fileUrl, itemTitle, siteOf, typeIcon } from "../components/ItemViews.ts"
import { segmented } from "../components/Controls.ts"
import { ShareDialog } from "../components/ShareDialog.ts"
import { SelectMenu } from "../components/SelectMenu.ts"
import { FolderPicker } from "../components/Folders.ts"
import { markdownView, withItemLinks } from "../components/MarkdownView.ts"
import { IconButton } from "../components/Tooltip.ts"
import { exactTime, timeView } from "../components/Time.ts"
import { AppRoute } from "../routes.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import {
  AddHighlight,
  DeleteHighlight,
  Notify,
  RefetchItems,
  RestoreItems,
  TrashItems,
  UpdateHighlight,
  UpdateItem,
  UploadCover
} from "../services/Commands.ts"
import { canSpeak, ReaderMarks, Speak, speakable, StopSpeaking } from "../components/Reader.ts"
import { GetItem, RelatedItems } from "../services/Library.ts"
import { strings } from "../strings.ts"

/** An image's AI caption, the first paragraph of its text, describes it best; else its summary or title. */
const altText = (item: ItemDetail) => item.content?.split("\n\n")[0]?.trim() || item.summary || item.title

const t = strings.item

const ItemMessage = UiSchema.TaggedEnum({
  ClickedRename: {},
  UpdatedTitle: { value: Schema.String },
  UpdatedUrl: { value: Schema.String },
  SubmittedTitle: {},
  SavedTitle: { ok: Schema.Boolean },
  CancelledTitle: {},
  UpdatedNote: { value: Schema.String },
  ClickedSaveNote: {},
  ClickedDiscardNote: {},
  ClickedNoteTab: { tab: Schema.Literals(["write", "preview"]) },
  UpdatedTagInput: { value: Schema.String },
  SubmittedTag: {},
  ClickedRemoveTag: { name: Schema.String },
  ClickedKeepTag: { name: Schema.String },
  ChangedFolder: { folderId: Schema.NullOr(Schema.String) },
/** Days from now, or `none` to clear it; `current` keeps the one set. */
  PickedReminder: { value: Schema.String },
  ClickedArchive: { archived: Schema.Boolean },
  ClickedReadLater: { readLater: Schema.Boolean },
  ClickedPin: { pinned: Schema.Boolean },
  ClickedTrash: {},
  ClickedRestore: {},
  ClickedRefetch: {},
  ClickedWayback: {},
  OpenedCover: {},
  ClosedCover: {},
  OpenedShare: {},
  ClosedShare: {},
  /** An image's address, or `null` for the page's own. */
  PickedCover: { url: Schema.NullOr(Schema.String) },
  PickedCoverFile: { files: Schema.Array(Schema.instanceOf(File)) },
  RejectedCoverFile: {},
  SavedNote: { ok: Schema.Boolean },
  SelectedText: { quote: Schema.String, prefix: Schema.String, top: Schema.Finite, left: Schema.Finite },
  ClearedSelection: {},
  ClickedHighlight: { withNote: Schema.Boolean },
  Highlighted: { id: Schema.NullOr(Schema.String), withNote: Schema.Boolean },
  ClickedEditHighlight: { id: Schema.String, note: Schema.String },
  UpdatedHighlightNote: { value: Schema.String },
  SubmittedHighlightNote: {},
  SavedHighlightNote: { ok: Schema.Boolean },
  CancelledHighlightNote: {},
  ClickedRemoveHighlight: { id: Schema.String },
  ClickedListen: {},
  ClickedStopListening: {},
  FinishedListening: {}
})
type ItemMessage = typeof ItemMessage.Type

const ItemModel = Schema.Struct({
  title: Schema.NullOr(Schema.String),
  /** A link's address while its title is being edited. */
  url: Schema.NullOr(Schema.String),
  coverOpen: Schema.Boolean,
  shareOpen: Schema.Boolean,
  note: Schema.NullOr(Schema.String),
  noteTab: Schema.Literals(["write", "preview"]),
  tagInput: Schema.String,
  /** Text selected in the reader, and where its button goes. */
  selection: Schema.NullOr(Schema.Struct({ quote: Schema.String, prefix: Schema.String, top: Schema.Finite, left: Schema.Finite })),
  /** The highlight whose note is being written. */
  highlightNote: Schema.NullOr(Schema.Struct({ id: Schema.String, text: Schema.String })),
  listening: Schema.Boolean
})
type Model = typeof ItemModel.Type


export const ItemPage = Html.component({
  name: "ItemPage",
  // `preview` is the library card it was opened from, shown while the item loads.
  props: Schema.Struct({ id: Schema.String, edit: Schema.Boolean, preview: Schema.optionalKey(Schema.Option(Item)) }),
  model: ItemModel,
  message: ItemMessage,
  queries: {
    item: { query: GetItem, args: ({ props }) => ({ id: props.id }) },
    related: { query: RelatedItems, args: ({ props }) => ({ id: props.id }) }
  },
}).make({
  init: ($) =>
    $.set({
      title: null,
      url: null,
      coverOpen: false,
      shareOpen: false,
      note: null,
      noteTab: "write" as const,
      tagInput: "",
      selection: null,
      highlightNote: null,
      listening: false
    }),
  // The navigation settles once the item is here, so the router announces its
  // title and focuses the editor when the page was opened to write.
  subscriptions: ({ queries }) => {
    const item = AsyncResult.isSuccess(queries.item) ? queries.item.value : undefined
    return [
      AsyncResult.isInitial(queries.item) && Router.unsettled,
      item !== undefined && HtmlSubscription.shortcuts([
        { key: "r", message: ItemMessage.ClickedRename() },
        ...(item.state === "active" ? [{ key: "l", message: ItemMessage.ClickedReadLater({ readLater: item.readLaterAt === null }) }] : []),
        ...(item.state === "trashed" ? [] : [
          { key: "p", message: ItemMessage.ClickedPin({ pinned: item.pinnedAt === null }) },
          { key: "a", message: ItemMessage.ClickedArchive({ archived: item.state === "active" }) },
          { key: "#", message: ItemMessage.ClickedTrash() }
        ])
      ])
    ]
  },
  update: ($, message) => {
    const item = AsyncResult.isSuccess($.queries.item) ? $.queries.item.value : undefined
    if (item === undefined) return $.model
    const id = item.id
    const save = (patch: Parameters<typeof UpdateItem.make>[0]["patch"]) =>
      UpdateItem.make({ id, patch, quiet: false }).pipe(Command.asNoop)
    return ItemMessage.match(message, {
      ClickedRename: () => $.evolve({ title: item.title, url: item.type === "link" ? item.url : null }),
      UpdatedTitle: ({ value }) => $.evolve({ title: value }),
      UpdatedUrl: ({ value }) => $.evolve({ url: value }),
      // The form stays open until the change lands, so a refused address can be fixed.
      SubmittedTitle: () => {
        const title = $.model.title !== null && $.model.title.trim() !== item.title ? { title: $.model.title } : {}
        const url = $.model.url !== null && $.model.url.trim() !== "" && $.model.url.trim() !== item.url ? { url: $.model.url.trim() } : {}
        return Object.keys({ ...title, ...url }).length === 0
          ? $.evolve({ title: null, url: null })
          : $.run(UpdateItem.make({ id, patch: { ...title, ...url }, quiet: false }).pipe(Command.map((ok) => ItemMessage.SavedTitle({ ok }))))
      },
      SavedTitle: ({ ok }) => ok ? $.evolve({ title: null, url: null }) : $.model,
      CancelledTitle: () => $.evolve({ title: null, url: null }),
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
      ChangedFolder: ({ folderId }) => $.run(save({ folderId })),
      PickedReminder: ({ value }) =>
        value === "current" ? $.model : value === "none" ? $.run(save({ remindAt: null })) : $.run(save({ remindAt: reminderTime(Number(value)) })),
      ClickedArchive: ({ archived }) => $.run(save({ archived })),
      ClickedReadLater: ({ readLater }) => $.run(save({ readLater })),
      ClickedPin: ({ pinned }) => $.run(save({ pinned })),
      ClickedTrash: () => $.run(TrashItems.make({ ids: [id] }).pipe(Command.asNoop)),
      ClickedRestore: () => $.run(RestoreItems.make({ ids: [id] }).pipe(Command.asNoop)),
      ClickedRefetch: () => $.run(RefetchItems.make({ ids: [id] }).pipe(Command.asNoop)),
      ClickedWayback: () => $.run(RefetchItems.make({ ids: [id], from: "wayback" }).pipe(Command.asNoop)),
      OpenedCover: () => $.evolve({ coverOpen: true }),
      ClosedCover: () => $.evolve({ coverOpen: false }),
      OpenedShare: () => $.evolve({ shareOpen: true }),
      ClosedShare: () => $.evolve({ shareOpen: false }),
      PickedCover: ({ url }) =>
        url === item.coverUrl ? $.evolve({ coverOpen: false }) : $.evolve({ coverOpen: false }).run(save({ coverUrl: url })),
      PickedCoverFile: ({ files: [file] }) =>
        file === undefined ? $.model : $.evolve({ coverOpen: false }).run(UploadCover.make({ id, file }).pipe(Command.asNoop)),
      RejectedCoverFile: () => $.run(Notify.make({ message: t.coverRejected })),
      SelectedText: (selection) => $.evolve({ selection }),
      ClearedSelection: () => $.model.selection === null ? $.model : $.evolve({ selection: null }),
      ClickedHighlight: ({ withNote }) => {
        const selection = $.model.selection
        if (selection === null) return $.model
        return $.evolve({ selection: null }).run(
          AddHighlight.make({ itemId: id, quote: selection.quote, prefix: selection.prefix }).pipe(
            Command.map((made) => ItemMessage.Highlighted({ id: made, withNote }))
          )
        )
      },
      Highlighted: ({ id: made, withNote }) => made !== null && withNote ? $.evolve({ highlightNote: { id: made, text: "" } }) : $.model,
      ClickedEditHighlight: ({ id: highlightId, note }) => $.evolve({ highlightNote: { id: highlightId, text: note } }),
      UpdatedHighlightNote: ({ value }) => $.model.highlightNote === null ? $.model : $.evolve({ highlightNote: { ...$.model.highlightNote, text: value } }),
      SubmittedHighlightNote: () => {
        const editing = $.model.highlightNote
        if (editing === null) return $.model
        const current = item.highlights.find((highlight) => highlight.id === editing.id)
        if (current === undefined || current.note === editing.text.trim()) return $.evolve({ highlightNote: null })
        return $.run(
          UpdateHighlight.make({ id: editing.id, note: editing.text }).pipe(Command.map((ok) => ItemMessage.SavedHighlightNote({ ok })))
        )
      },
      SavedHighlightNote: ({ ok }) => ok ? $.evolve({ highlightNote: null }) : $.model,
      CancelledHighlightNote: () => $.evolve({ highlightNote: null }),
      ClickedRemoveHighlight: ({ id: highlightId }) =>
        $.evolve({ highlightNote: $.model.highlightNote?.id === highlightId ? null : $.model.highlightNote })
          .run(DeleteHighlight.make({ id: highlightId }).pipe(Command.asNoop)),
      ClickedListen: () =>
        $.model.listening || item.content === null
          ? $.model
          : $.evolve({ listening: true }).run(
            Speak.make({ pieces: speakable(`${item.title}.\n\n${item.content}`), lang: "" }).pipe(Command.map(() => ItemMessage.FinishedListening()))
          ),
      ClickedStopListening: () => $.evolve({ listening: false }).run(StopSpeaking.make().pipe(Command.asNoop)),
      FinishedListening: () => $.evolve({ listening: false })
    })
  },
  head: ($) => [Head.title(AsyncResult.isSuccess($.queries.item) ? itemTitle($.queries.item.value) : t.loading)],
  view: (h, model) => {
    const related = AsyncResult.isSuccess(h.queries.related) ? h.queries.related.value : []
    const back = [{ href: AppRoute.Library.href(), label: strings.library.everything }]
    return h.article.class("screen").children(
      AsyncResult.match(h.queries.item, {
        // Opened from the library: show what its card knew until the rest arrives.
        onInitial: () =>
          Option.match(previewOf(h.props.preview ?? Option.none(), h.props.id), {
            onNone: () => [
              appBar(h, { title: t.loading, heading: false, crumbs: back }),
              h.p.class("muted", "pad").attr("aria-busy", "true").children(strings.loading)
            ],
            onSome: (card) => [
              appBar(h, { title: itemTitle(card), heading: false, crumbs: back }),
              h.div.attr("aria-busy", "true").children(itemView(h, { ...card, folderPath: null, content: null, snapshot: null, archiveUrl: null, highlights: [], links: [], backlinks: [] }, model, [], false))
            ]
          }),
        onFailure: (failure) => [
          appBar(h, { title: Option.exists(AsyncResult.error(failure), (error) => error.notFound) ? t.notFound : strings.errors.generic, crumbs: back }),
          h.div.class("pad").children(h.a.attr("href", AppRoute.Library.href()).children(strings.notFound.back))
        ],
        onSuccess: ({ value }) => [
          appBar(h, { title: itemTitle(value), heading: false, crumbs: back, actions: [actions(h, value)] }),
          itemView(h, value, model, related, h.props.edit),
          value.type === "link" && coverDialog(h, value, model.coverOpen),
          value.state !== "trashed" && ShareDialog(h, {
            key: "share",
            props: { kind: "item", target: value.id, label: itemTitle(value), open: model.shareOpen },
            onEmit: { Closed: () => ItemMessage.ClosedShare() }
          })
        ]
      })
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(
      GetItem.layer,
      RelatedItems.layer,
      UpdateItem.layer,
      TrashItems.layer,
      RestoreItems.layer,
      RefetchItems.layer,
      UploadCover.layer,
      Notify.layer,
      AddHighlight.layer,
      UpdateHighlight.layer,
      DeleteHighlight.layer,
      Speak.layer,
      StopSpeaking.layer
    ).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)

type H = Html.H<ItemMessage>

/** The library's card for this item, when the last one handed over is it. */
const previewOf = (preview: Option.Option<Item>, id: string) => Option.filter(preview, (card) => card.id === id)

const itemView = (h: H, item: ItemDetail, model: Model, related: ReadonlyArray<Item>, editing: boolean) => {
  const minutes = item.type === "link" ? readingMinutes(item.wordCount) : null
  return h.div.class("item-page").children(
    h.div.class("item-main").children(
      h.header.class("item-header").children(
        sourceLine(h, item),
        titleBlock(h, item, model)
      ),
      item.state === "trashed" && item.trashedAt !== null && h.p.class("notice").children(t.inTrash(exactTime(item.trashedAt))),
      item.fetchStatus === "failed" && h.div.class("notice", "notice-row").attr("role", "status").children(
        h.p(`${t.fetchFailed} ${item.fetchError ?? ""}`),
        item.type === "link" && h.div.class("notice-actions").children(
          Button(h, { element: h.button.class("button", "small", "quiet"), onPress: ItemMessage.ClickedWayback() }).children(t.fromWayback),
          Button(h, { element: h.button.class("button", "small"), onPress: ItemMessage.ClickedRefetch() })
            .children(icon(h, "refresh"), t.tryAgain)
        )
      ),
      item.fetchStatus !== "failed" && item.fetchStatus !== "pending" && item.brokenAt !== null && item.archiveUrl === null &&
        h.div.class("notice", "notice-row").attr("role", "status").children(
          h.p(t.linkBroken(exactTime(item.brokenAt))),
          Button(h, { element: h.button.class("button", "small"), onPress: ItemMessage.ClickedWayback() }).children(t.fromWayback)
        ),
      item.fetchStatus === "ok" && item.archiveUrl !== null && h.p.class("notice", "muted").children(
        `${t.waybackText} `,
        h.a.attrs({ href: item.archiveUrl, target: "_blank", rel: "noopener noreferrer" }).children(t.waybackOpen)
      ),
      item.fetchStatus === "pending" && h.p.class("notice").attr("role", "status").children(t.fetching),
      item.type === "link" && coverOf(item) !== null &&
        h.img.class("item-hero").attrs({ src: coverOf(item)!, alt: "", decoding: "async", loading: "lazy", referrerpolicy: "no-referrer" }),
      item.type === "image" && item.file !== null && h.figure.class("image-viewer").children(
        h.a.attrs({ href: fileUrl(item.file.id), target: "_blank", rel: "noopener" }).children(
          h.img.attrs({ src: fileUrl(item.file.id), alt: altText(item), decoding: "async" })
        )
      ),
      item.type === "pdf" && item.file !== null && h.section.class("pdf-viewer").attr("aria-label", t.pdfViewer).children(
        h.iframe.attrs({ src: fileUrl(item.file.id), title: item.title, loading: "lazy" })
      ),
      item.summary !== null && h.section.class("summary").attr("aria-label", t.summary).children(
        h.p.class("summary-label").children(icon(h, "sparkles"), t.summary),
        h.p(item.summary)
      ),
      noteSection(h, item, model, editing),
      highlightsSection(h, item, model),
      item.type === "link" && item.content !== null && item.content !== "" && readerView(h, item, item.content, model)
    ),
    details(h, item, model, minutes, related)
  )
}

/**
 * The page's text. Selecting some shows a button to highlight it; the
 * highlights are painted over the text without changing it.
 */
const readerView = (h: H, item: ItemDetail, content: string, model: Model) =>
  h.div.class("reader-wrap").children(
    canSpeak() && h.div.class("reader-bar").children(
      model.listening
        ? h.button.class("button", "small").attr("type", "button").on("click", ItemMessage.ClickedStopListening())
          .children(icon(h, "square"), t.stopListening)
        : h.button.class("button", "small", "quiet").attrs({ type: "button", title: t.listenHint })
          .on("click", ItemMessage.ClickedListen()).children(icon(h, "headphones"), t.listen)
    ),
    h.div.class("reader-frame").children(
      h.section.class("reader").attr("aria-label", t.reader).onMount(
        ReaderMarks({ marks: item.highlights.map(({ id, quote, prefix }) => ({ id, quote, prefix })) }).pipe(
          Mount.map((event) => event._tag === "Selected" ? ItemMessage.SelectedText(event) : ItemMessage.ClearedSelection())
        )
      ).children(markdownView(h, content)),
      model.selection !== null && item.state !== "trashed" && h.div.class("highlight-pop").attrs({ role: "toolbar", "aria-label": t.highlight })
        .style({ top: `${model.selection.top}px`, left: `${model.selection.left}px` }).children(
          h.button.class("button", "small").attr("type", "button").on("click", ItemMessage.ClickedHighlight({ withNote: false }))
            .children(icon(h, "highlighter"), t.highlight),
          h.button.class("button", "small").attr("type", "button").on("click", ItemMessage.ClickedHighlight({ withNote: true }))
            .children(icon(h, "comment"), t.highlightWithNote)
        )
    )
  )

/** Passages marked in the page, each with its note. Hidden when there are none. */
const highlightsSection = (h: H, item: ItemDetail, model: Model) =>
  item.highlights.length > 0 && h.section.class("highlights").attr("aria-labelledby", "highlights-heading").children(
    h.h2.id("highlights-heading").children(t.highlights),
    h.ul.class("highlight-list").children(item.highlights.map((highlight) => {
      const editing = model.highlightNote?.id === highlight.id ? model.highlightNote : null
      return h.li.key(highlight.id).class("highlight-entry").children(
        h.blockquote.class("highlight-quote").children(highlight.quote),
        editing !== null
          ? h.form.class("highlight-note-form").on("submit", ItemMessage.SubmittedHighlightNote()).children(
            h.label.class("visually-hidden").attr("for", `note-${highlight.id}`).children(t.highlightNote),
            h.textarea.class("textarea", "highlight-note-input").id(`note-${highlight.id}`)
              .attrs({ placeholder: t.highlightNotePlaceholder, rows: "2", autofocus: "" })
              .value(editing.text)
              .on("input", ({ value }) => ItemMessage.UpdatedHighlightNote({ value }))
              .on("keydown", HtmlKeyboard.shortcuts([
                { key: "Enter", mod: true, message: ItemMessage.SubmittedHighlightNote(), whileTyping: true },
                { key: "Escape", message: ItemMessage.CancelledHighlightNote(), whileTyping: true }
              ])),
            h.div.class("note-actions").children(
              h.button.class("button", "primary", "small").attr("type", "submit").children(t.saveHighlightNote),
              h.button.class("button", "quiet", "small").attr("type", "button").on("click", ItemMessage.CancelledHighlightNote()).children(t.discard)
            )
          )
          : highlight.note !== "" && h.p.class("highlight-note").children(highlight.note),
        editing === null && h.div.class("highlight-actions").children(
          h.button.class("button", "quiet", "small").attr("type", "button")
            .on("click", ItemMessage.ClickedEditHighlight({ id: highlight.id, note: highlight.note }))
            .children(icon(h, "comment"), highlight.note === "" ? t.addNote : t.editNote),
          h.button.class("button", "quiet", "small").attrs({ type: "button", "aria-label": t.removeHighlight, title: t.removeHighlight })
            .on("click", ItemMessage.ClickedRemoveHighlight({ id: highlight.id })).children(icon(h, "x"))
        )
      )
    }))
  )

/** Where it came from: the site with its icon for a link, else what kind of thing it is. */
const sourceLine = (h: H, item: ItemDetail) => {
  const site = siteOf(item)
  return h.p.class("item-source").children(
    item.faviconUrl !== null
      ? h.img.class("favicon").attrs({ src: item.faviconUrl, alt: "", width: "16", height: "16", loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" })
      : icon(h, item.type === "link" ? "link" : item.type === "note" ? "pencil" : item.type === "pdf" ? "file" : "image"),
    item.url !== null && site !== null
      ? h.a.attrs({ href: item.url, target: "_blank", rel: "noopener noreferrer" }).children(site)
      : h.span(t.types[item.type])
  )
}

const titleBlock = (h: H, item: ItemDetail, model: Model) =>
  model.title === null
    ? h.div.class("title-row").children(
      h.h1.class("item-title").children(itemTitle(item)),
      IconButton(h, {
        key: "rename",
        props: { label: t.rename, icon: "pencil", keys: ["R"], small: true, className: "title-edit" },
        onEmit: { Pressed: () => ItemMessage.ClickedRename() }
      })
    )
    : h.form.class("title-form").on("submit", ItemMessage.SubmittedTitle()).children(
      h.label.class("visually-hidden").attr("for", "item-title").children(t.title),
      Input(h, {
        element: h.input.class("input", "title-input").id("item-title").attrs({ autofocus: "" }),
        props: { value: model.title },
        onUpdate: ({ value }) => ItemMessage.UpdatedTitle({ value })
      }).on("keydown", HtmlKeyboard.shortcuts([{ key: "Escape", message: ItemMessage.CancelledTitle(), whileTyping: true }])),
      model.url !== null && [
        h.label.class("visually-hidden").attr("for", "item-url").children(t.address),
        Input(h, {
          element: h.input.class("input").id("item-url").attrs({ type: "url", placeholder: t.address, autocomplete: "off", spellcheck: "false" }),
          props: { value: model.url },
          onUpdate: ({ value }) => ItemMessage.UpdatedUrl({ value })
        }).on("keydown", HtmlKeyboard.shortcuts([{ key: "Escape", message: ItemMessage.CancelledTitle(), whileTyping: true }]))
      ],
      h.div.class("row-actions").children(
        Button(h, { element: h.button.class("button", "quiet", "small"), onPress: ItemMessage.CancelledTitle() }).children(t.cancel),
        Button(h, { element: h.button.class("button", "primary", "small"), props: { type: "submit" } }).children(t.save)
      )
    )

/** The quiet column beside the content: where it's filed, its tags, a few facts, and related items. */
const reminderChoices = [
  { value: "1", label: t.remindTomorrow },
  { value: "3", label: t.remindDays(3) },
  { value: "7", label: t.remindWeek },
  { value: "30", label: t.remindMonth }
]

/** Nine in the morning, so many days from today, on this device's clock. */
const reminderTime = (days: number) => {
  const at = new Date()
  at.setDate(at.getDate() + days)
  at.setHours(9, 0, 0, 0)
  return at.getTime()
}

const details = (h: H, item: ItemDetail, model: Model, minutes: number | null, related: ReadonlyArray<Item>) =>
  h.aside.class("item-details").attr("aria-label", t.details).children(
    h.dl.class("detail-list").children(
      h.div.class("detail").children(
        h.dt(t.folder),
        h.dd(item.state === "trashed"
          ? h.span(item.folderPath ?? t.noFolder)
          : FolderPicker(h, {
            key: "folder",
            props: { value: item.folderId, label: t.folder },
            onEmit: { Picked: ({ folderId }) => ItemMessage.ChangedFolder({ folderId }) }
          }))
      ),
      h.div.class("detail").children(h.dt(strings.library.tags), h.dd(tagsSection(h, item, model))),
      item.state !== "trashed" && h.div.class("detail").children(
        h.dt(t.reminder),
        h.dd.class("reminder-select").children(SelectMenu(h, {
          key: "reminder",
          props: {
            label: t.reminder,
            hideLabel: true,
            value: item.remindAt === null ? "none" : "current",
            items: [
              ...(item.remindAt === null ? [] : [{ value: "current", label: exactTime(item.remindAt) }]),
              { value: "none", label: item.remindAt === null ? t.noReminder : t.clearReminder },
              ...reminderChoices
            ]
          },
          onEmit: { Picked: ({ value }) => ItemMessage.PickedReminder({ value }) }
        }))
      )
    ),
    h.dl.class("fact-list").children(
      h.div.class("fact").children(
        h.dt(t.status),
        h.dd(item.state === "trashed" ? t.trashed : item.state === "archived" ? t.archived : item.readLaterAt !== null ? t.inReadLater : t.inbox)
      ),
      h.div.class("fact").children(h.dt(t.saved), h.dd(timeView(h, item.savedAt))),
      minutes !== null && h.div.class("fact").children(h.dt(t.readingTime), h.dd(t.minutes(minutes)))
    ),
    linkedFromSection(h, item.backlinks),
    relatedSection(h, related)
  )

const itemHrefs = {
  item: (id: string) => AppRoute.Item.href({ params: { id } }),
  search: (q: string) => AppRoute.Library.href({ search: { q } })
}

/** Items whose notes link here, with `[[Title]]` or a link to this page. Hidden when there are none. */
const linkedFromSection = (h: H, items: ReadonlyArray<LinkedItem>) =>
  items.length > 0 && h.section.class("related").attr("aria-labelledby", "linked-heading").children(
    h.h2.id("linked-heading").children(t.linkedFrom),
    h.ul.class("related-list").children(items.map((item) =>
      h.li.key(item.id).children(
        h.a.class("related-link").attr("href", AppRoute.Item.href({ params: { id: item.id } })).children(
          h.span.class("favicon", "favicon-fallback").children(icon(h, typeIcon[item.type])),
          h.span.class("related-text").children(h.span.class("related-title").children(item.title || item.url || strings.library.untitled))
        )
      )
    ))
  )

/** Other items about the same thing, as a short list of titles. Hidden when there are none. */
const relatedSection = (h: H, items: ReadonlyArray<Item>) =>
  items.length > 0 && h.section.class("related").attr("aria-labelledby", "related-heading").children(
    h.h2.id("related-heading").children(t.related),
    h.ul.class("related-list").children(items.map((item) => {
      const site = siteOf(item)
      return h.li.key(item.id).children(
        h.a.class("related-link").attr("href", AppRoute.Item.href({ params: { id: item.id } })).children(
          favicon(h, item),
          h.span.class("related-text").children(
            h.span.class("related-title").children(itemTitle(item)),
            site !== null && h.span.class("related-site").children(site)
          )
        )
      )
    }))
  )

const iconButton = (h: H, key: string, label: string, name: IconName, keys: ReadonlyArray<string>, message: ItemMessage) =>
  IconButton(h, { key, props: { label, icon: name, keys }, onEmit: { Pressed: () => message } })

/** The item's state changes as quiet icon buttons, then download and open as labelled ones. */
const actions = (h: H, item: ItemDetail) =>
  h.div.class("item-actions").attrs({ role: "toolbar", "aria-label": t.actions }).children(
    item.type === "link" && item.state !== "trashed" && [
      iconButton(h, "refetch", t.refetch, "refresh", [], ItemMessage.ClickedRefetch()),
      iconButton(h, "cover", t.cover, "image", [], ItemMessage.OpenedCover())
    ],
    item.state !== "trashed" && iconButton(
      h,
      "pin",
      item.pinnedAt === null ? strings.library.pin : strings.library.unpin,
      item.pinnedAt === null ? "pin" : "pinOff",
      ["P"],
      ItemMessage.ClickedPin({ pinned: item.pinnedAt === null })
    ),
    item.state === "active" && iconButton(
      h,
      "later",
      item.readLaterAt === null ? strings.library.readLater : strings.library.markRead,
      item.readLaterAt === null ? "later" : "bookCheck",
      ["L"],
      ItemMessage.ClickedReadLater({ readLater: item.readLaterAt === null })
    ),
    item.state === "active" && iconButton(h, "archive", strings.library.archiveAction, "archive", ["A"], ItemMessage.ClickedArchive({ archived: true })),
    item.state === "archived" && iconButton(h, "unarchive", strings.library.unarchive, "archiveRestore", ["A"], ItemMessage.ClickedArchive({ archived: false })),
    item.state !== "trashed" && iconButton(h, "share", strings.shareLinks.share, "share", [], ItemMessage.OpenedShare()),
    item.state === "trashed"
      ? iconButton(h, "restore", strings.library.restore, "restore", [], ItemMessage.ClickedRestore())
      : iconButton(h, "trash", strings.library.trashAction, "trash", ["#"], ItemMessage.ClickedTrash()),
    item.file !== null && h.a.class("button", "small").attrs({ href: fileUrl(item.file.id), download: item.file.name ?? "" })
      .children(icon(h, "download"), t.download),
    item.snapshot !== null && h.a.class("button", "small")
      .attrs({ href: fileUrl(item.snapshot.fileId), target: "_blank", rel: "noopener", title: t.snapshotHint(exactTime(item.snapshot.savedAt)) })
      .children(icon(h, "fileText"), t.snapshot),
    item.url !== null && h.a.class("button", "small", "primary").attrs({ href: item.url, target: "_blank", rel: "noopener noreferrer" })
      .children(icon(h, "externalLink"), strings.library.openOriginal)
  )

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
        Input(h, {
          element: h.input.class("input", "tag-input").id("tag-input").attrs({ placeholder: t.addTag, autocomplete: "off" }),
          props: { value: model.tagInput },
          onUpdate: ({ value }) => ItemMessage.UpdatedTagInput({ value })
        })
      )
    )
  )

const noteSection = (h: H, item: ItemDetail, model: Model, editing: boolean) => {
  const text = model.note ?? item.note
  const dirty = model.note !== null && model.note !== item.note
  return h.section.class("note-section", item.type === "note" && "is-note").attr("aria-label", t.note).children(
    h.div.class("section-head").children(
      h.h2(t.note),
      segmented(h, {
        key: "note-tab",
        label: t.noteView,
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
        text.trim() === "" ? h.p.class("muted").children(t.nothingYet) : markdownView(h, withItemLinks(text, item.links, itemHrefs))
      )
    ),
    dirty && h.div.class("note-actions").children(
      Button(h, { element: h.button.class("button", "primary", "small"), onPress: ItemMessage.ClickedSaveNote() }).children(t.saveNote),
      Button(h, { element: h.button.class("button", "quiet", "small"), onPress: ItemMessage.ClickedDiscardNote() }).children(t.discard)
    )
  )
}

/**
 * Images a link's cover can be: the one chosen now, the page's share image,
 * then the images in its saved text.
 */
const coverChoices = (item: ItemDetail) => {
  const inText = [...(item.content ?? "").matchAll(/!\[[^\]]*\]\(\s*<?(https?:\/\/[^)\s>]+)/g)].map((match) => match[1]!)
  const all = [item.coverUrl, item.previewImageUrl, ...inText].filter((src): src is string => src !== null)
  return [...new Set(all)].slice(0, 24)
}

/** Picks a link's cover from the page's images, or takes an uploaded or dropped one. */
const coverDialog = (h: H, item: ItemDetail, open: boolean) => {
  const current = coverOf(item)
  const choices = coverChoices(item)
  return Dialog(h, {
    key: "cover",
    props: { open },
    onEmit: {
      RequestedOpen: () => ItemMessage.OpenedCover(),
      RequestedClose: () => ItemMessage.ClosedCover(),
      Settled: () => undefined
    },
    view: (dialog) =>
      h.div.class("dialog-root").children(dialog.portal(h.div)?.children(
        dialog.backdrop(h.div.class("dialog-backdrop")),
        dialog.viewport(h.div.class("dialog-viewport")).children(
          FileDrop(h, {
            props: { accept: ["image/*"], multiple: false, maxSize: ByteSize.mebibytes(50) },
            onEmit: {
              Picked: ({ files }) => ItemMessage.PickedCoverFile({ files }),
              Rejected: () => ItemMessage.RejectedCoverFile()
            },
            view: (drop) =>
              drop.root(dialog.popup(h.div.class("dialog", "cover-dialog"))).children(
                dialog.title(h.h2).children(t.coverTitle),
                dialog.description(h.p.class("muted")).children(choices.length === 0 ? t.noImages : t.coverHint),
                choices.length > 0 && h.ul.class("cover-grid").children(choices.map((src, n) =>
                  h.li.key(src).children(
                    h.button.class("cover-choice").attrs({
                      type: "button",
                      "aria-pressed": src === current ? "true" : "false",
                      "aria-label": src === item.previewImageUrl ? t.pageImage : t.coverOption(n + 1)
                    }).on("click", ItemMessage.PickedCover({ url: src === item.previewImageUrl ? null : src })).children(
                      h.img.attrs({ src, alt: "", loading: "lazy", decoding: "async", ...(src.startsWith("/") ? {} : { referrerpolicy: "no-referrer" }) })
                    )
                  )
                )),
                h.div.class("dialog-actions").children(
                  drop.trigger(h.button.class("button", "cover-upload")).children(icon(h, "upload"), t.uploadCover),
                  item.coverUrl !== null &&
                    Button(h, { element: h.button.class("button", "quiet"), onPress: ItemMessage.PickedCover({ url: null }) })
                      .children(item.previewImageUrl === null ? t.removeCover : t.usePageImage),
                  dialog.close(h.button.class("button")).children(t.cancel)
                )
              )
          })
        )
      ))
  })
}
