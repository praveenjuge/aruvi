import { Item, type ItemDetail, type LinkedItem, readingMinutes } from "@aruvi/api/domain/Item"
import { ByteSize, Layer, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Head, Mount, Router, UiSchema, type View } from "effect/ui"
import { Html, HtmlKeyboard, HtmlSubscription } from "effect/ui/html"
import { Button, Dialog, Drawer, FileDrop, Input, Menu } from "effect/ui/kit"
import { appBar } from "../components/AppBar.ts"
import { icon, type IconName } from "../components/Icons.ts"
import { coverOf, fileUrl, itemTitle, siteOf } from "../components/ItemViews.ts"
import { ShareDialog } from "../components/ShareDialog.ts"
import { SelectMenu } from "../components/SelectMenu.ts"
import { FolderPicker } from "../components/Folders.ts"
import { TagAdder } from "../components/TagAdder.ts"
import { markdownView, withItemLinks } from "../components/MarkdownView.ts"
import { IconButton } from "../components/Tooltip.ts"
import { dayOf, exactTime } from "../components/Time.ts"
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
import { TakeFocus } from "../components/TakeFocus.ts"
import { canSpeak, EditOnClick, ReaderMarks, Speak, speakable, StopSpeaking } from "../components/Reader.ts"
import { type ItemList, OpenedFrom } from "../services/ItemPreview.ts"
import { DetailsOpen } from "../services/Layout.ts"
import { GetItem, RelatedItems } from "../services/Library.ts"
import { strings } from "../strings.ts"

/** An image's AI caption, the first paragraph of its text, describes it best; else its summary or title. */
const altText = (item: ItemDetail) => item.content?.split("\n\n")[0]?.trim() || item.summary || item.title

const t = strings.item

/** Where the details fit beside the page. Narrower, they slide over it; on a phone, up from the bottom. */
const WIDE = "(min-width: 1024px)"
const PHONE = "(max-width: 640px)"

const matches = (query: string) => typeof matchMedia === "function" && matchMedia(query).matches

const ItemMessage = UiSchema.TaggedEnum({
  ChangedWidth: { wide: Schema.Boolean },
  ChangedPhone: { phone: Schema.Boolean },
  ToggledDetails: {},
  ClosedSheet: {},
  OpenedMenu: {},
  ClosedMenu: {},
  PickedAction: { value: Schema.String },
  ClickedRename: {},
  UpdatedTitle: { value: Schema.String },
  UpdatedUrl: { value: Schema.String },
  SubmittedTitle: {},
  SavedTitle: { ok: Schema.Boolean },
  CancelledTitle: {},
  ClickedEditNote: {},
  UpdatedNote: { value: Schema.String },
  ClickedSaveNote: {},
  ClickedDiscardNote: {},
  AddedTags: { names: Schema.Array(Schema.String) },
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
  wide: Schema.Boolean,
  phone: Schema.Boolean,
  /** The details over the page, on a screen without room beside it. Each item starts without them. */
  sheetOpen: Schema.Boolean,
  menuOpen: Schema.Boolean,
  /** The note as typed, kept while it isn't saved, and whether its editor shows. */
  note: Schema.NullOr(Schema.String),
  editingNote: Schema.Boolean,
  /** Text selected in the reader, and where its button goes. */
  selection: Schema.NullOr(Schema.Struct({ quote: Schema.String, prefix: Schema.String, top: Schema.Finite, left: Schema.Finite })),
  /** The highlight whose note is being written. */
  highlightNote: Schema.NullOr(Schema.Struct({ id: Schema.String, text: Schema.String })),
  listening: Schema.Boolean
})
type Model = typeof ItemModel.Type

/**
 * Whether the details show. Writing a note there brings them out for as long
 * as it takes, without changing what the person chose.
 */
const detailsShown = (model: Model, chosen: boolean, type: Item["type"] | undefined) =>
  (model.wide ? chosen : model.sheetOpen) || model.highlightNote !== null || (model.editingNote && type !== undefined && type !== "note")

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
  reads: { detailsOpen: DetailsOpen, openedFrom: OpenedFrom }
}).make({
  init: ($) =>
    $.set({
      title: null,
      url: null,
      coverOpen: false,
      shareOpen: false,
      wide: matches(WIDE),
      phone: matches(PHONE),
      sheetOpen: false,
      menuOpen: false,
      note: null,
      editingNote: $.props.edit,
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
      HtmlSubscription.onMediaQuery(WIDE, (wide) => ItemMessage.ChangedWidth({ wide })),
      HtmlSubscription.onMediaQuery(PHONE, (phone) => ItemMessage.ChangedPhone({ phone })),
      HtmlSubscription.shortcuts([
        { key: "i", message: ItemMessage.ToggledDetails() },
        ...(item?.state === "active" ? [{ key: "l", message: ItemMessage.ClickedReadLater({ readLater: item.readLaterAt === null }) }] : []),
        ...(item === undefined || item.state === "trashed" ? [] : [
          { key: "r", message: ItemMessage.ClickedRename() },
          { key: "e", message: ItemMessage.ClickedEditNote() },
          { key: "p", message: ItemMessage.ClickedPin({ pinned: item.pinnedAt === null }) },
          { key: "a", message: ItemMessage.ClickedArchive({ archived: item.state === "active" }) },
          { key: "#", message: ItemMessage.ClickedTrash() }
        ])
      ])
    ]
  },
  update: ($, incoming) => {
    // A press counts from the moment its button shows, which can be before the rest of the item arrives.
    const item = itemOf($.queries.item, $.props)
    // An action picked from ⋯ is the message it stands for. The links among them open by themselves.
    const message = incoming._tag === "PickedAction" && item !== undefined
      ? moreActions(item, $.model).find((action) => action.value === incoming.value)?.message
      : incoming
    if (message === undefined) return $.model
    const closed = { sheetOpen: false, editingNote: false, highlightNote: null }
    switch (message._tag) {
      case "ChangedWidth":
        return $.evolve({ wide: message.wide })
      case "ChangedPhone":
        return $.evolve({ phone: message.phone })
      case "ToggledDetails": {
        const shown = detailsShown($.model, $.reads.detailsOpen, item?.type)
        const next = shown ? $.evolve(item?.type === "note" ? { sheetOpen: false, highlightNote: null } : closed) : $.evolve({ sheetOpen: !$.model.wide })
        return $.model.wide ? next.run(DetailsOpen.set(!shown)) : next
      }
      case "ClosedSheet":
        return $.evolve(item?.type === "note" ? { sheetOpen: false } : closed)
    }
    if (item === undefined) return $.model
    const id = item.id
    const save = (patch: Parameters<typeof UpdateItem.make>[0]["patch"]) =>
      UpdateItem.make({ id, patch, quiet: false }).pipe(Command.asNoop)
    return ItemMessage.match(message, {
      ChangedWidth: () => $.model,
      ChangedPhone: () => $.model,
      ToggledDetails: () => $.model,
      ClosedSheet: () => $.model,
      OpenedMenu: () => $.evolve({ menuOpen: true }),
      ClosedMenu: () => $.evolve({ menuOpen: false }),
      PickedAction: () => $.model,
      // The title is on the page, so the details make way for it when they cover it.
      ClickedRename: () => $.evolve({ sheetOpen: false, title: item.title, url: item.type === "link" ? item.url : null }),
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
      ClickedEditNote: () => item.state === "trashed" ? $.model : $.evolve({ editingNote: true }),
      UpdatedNote: ({ value }) => $.evolve({ note: value }),
      ClickedSaveNote: () =>
        $.model.note === null || $.model.note === item.note
          ? $.evolve({ note: null, editingNote: false })
          : $.run(
            UpdateItem.make({ id, patch: { note: $.model.note }, quiet: false }).pipe(
              Command.map((ok) => ItemMessage.SavedNote({ ok }))
            )
          ),
      SavedNote: ({ ok }) => ok ? $.evolve({ note: null, editingNote: false }) : $.model,
      ClickedDiscardNote: () => $.evolve({ note: null, editingNote: false }),
      AddedTags: ({ names }) => $.run(save({ addTags: names })),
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
      OpenedCover: () => $.evolve({ sheetOpen: false, coverOpen: true }),
      ClosedCover: () => $.evolve({ coverOpen: false }),
      OpenedShare: () => $.evolve({ sheetOpen: false, shareOpen: true }),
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
    const loaded = AsyncResult.isSuccess(h.queries.item) ? h.queries.item.value : undefined
    const item = itemOf(h.queries.item, h.props)
    const list = Option.getOrUndefined(Option.filter(h.reads.openedFrom, ({ items }) => items.some(({ id }) => id === h.props.id)))
    const back = list ?? (item?.state === "trashed"
      ? { href: AppRoute.Trash.href(), label: strings.library.trash }
      : { href: AppRoute.Library.href(), label: strings.library.everything })
    if (AsyncResult.isFailure(h.queries.item) && item === undefined) {
      return h.article.class("screen").children(
        appBar(h, { title: Option.exists(AsyncResult.error(h.queries.item), (error) => error.notFound) ? t.notFound : strings.errors.generic, back }),
        h.div.class("pad").children(h.a.attr("href", AppRoute.Library.href()).children(strings.notFound.back))
      )
    }
    const shown = detailsShown(model, h.reads.detailsOpen, item?.type)
    const related = AsyncResult.isSuccess(h.queries.related) ? h.queries.related.value : []
    const beside = model.wide && shown
    return h.article.class("screen", "item-screen", beside && "with-details").attr("aria-busy", `${loaded === undefined}`).children(
      h.div.class("item-column").children(
        appBar(h, { back }),
        item === undefined ? h.p.class("visually-hidden").children(strings.loading) : itemView(h, item, model, loaded === undefined, nextIn(list, item.id))
      ),
      // One button in one place, whether the details are open or not, so it keeps focus.
      h.div.class("details-toggle").children(
        IconButton(h, {
          key: "details",
          props: {
            label: shown ? t.hideDetails : t.showDetails,
            icon: model.phone ? "info" : "panelRight",
            keys: ["I"],
            expanded: shown,
            ...(beside ? { controls: "item-details" } : {})
          },
          onEmit: { Pressed: () => ItemMessage.ToggledDetails() }
        }),
        !shown && item !== undefined && ((item.type !== "note" && item.note !== "") || item.highlights.length > 0) && h.span.class("details-dot")
      ),
      beside && h.aside.class("item-details").id("item-details").attr("aria-label", t.details).children(
        h.div.class("details-bar").children(item !== undefined && actions(h, item, model)),
        item !== undefined && h.div.class("details-body").children(details(h, item, model, related))
      ),
      !model.wide && item !== undefined && detailsSheet(h, item, model, related, shown),
      loaded !== undefined && loaded.type === "link" && coverDialog(h, loaded, model.coverOpen),
      loaded !== undefined && loaded.state !== "trashed" && ShareDialog(h, {
        key: "share",
        props: { kind: "item", target: loaded.id, label: itemTitle(loaded), open: model.shareOpen },
        onEmit: { Closed: () => ItemMessage.ClosedShare() }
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

/** The item, or what the library's card knew of it until the rest arrives. */
const itemOf = <E>(result: AsyncResult.AsyncResult<ItemDetail, E>, props: { readonly id: string; readonly preview?: Option.Option<Item> }): ItemDetail | undefined => {
  if (AsyncResult.isSuccess(result)) return result.value
  const card = AsyncResult.isInitial(result) ? Option.getOrUndefined(props.preview ?? Option.none()) : undefined
  return card?.id === props.id
    ? { ...card, folderPath: null, content: null, snapshot: null, archiveUrl: null, highlights: [], links: [], backlinks: [] }
    : undefined
}

/** The item after this one in the list it was opened from. */
const nextIn = (list: ItemList | undefined, id: string) => list?.items[list.items.findIndex((item) => item.id === id) + 1]

const itemView = (h: H, item: ItemDetail, model: Model, loading: boolean, next: ItemList["items"][number] | undefined) => {
  const header = h.header.class("item-header").children(titleBlock(h, item, model), sourceLine(h, item, model))
  const text = item.type === "link" && item.content !== null && item.content !== "" ? item.content : null
  return h.div.class("item-main", `is-${item.type}`, item.state === "trashed" && "is-trashed").children(
    item.type === "image" && item.file !== null && h.figure.class("image-viewer").children(
      h.a.attrs({ href: fileUrl(item.file.id), target: "_blank", rel: "noopener" }).children(
        h.img.attrs({ src: fileUrl(item.file.id), alt: altText(item), decoding: "async" })
      )
    ),
    header,
    notice(h, item),
    item.type === "pdf" && item.file !== null && h.section.class("pdf-viewer").attr("aria-label", t.pdfViewer).children(
      h.iframe.attrs({ src: fileUrl(item.file.id), title: item.title, loading: "lazy" })
    ),
    item.type === "note" && noteSection(h, item, model),
    item.fetchStatus === "pending" && text === null && h.div.class("fetching").children(
      h.div.class("skeleton").attr("aria-hidden", "true").children([0, 1, 2, 3, 4, 5, 6].map((n) => h.span.key(String(n)))),
      h.p.class("muted").attr("role", "status").children(t.fetching)
    ),
    // Without text to read, its picture says what it is.
    !loading && item.type === "link" && text === null && item.fetchStatus !== "pending" && coverOf(item) !== null &&
      h.img.class("item-hero").attrs({ src: coverOf(item)!, alt: "", decoding: "async", loading: "lazy", referrerpolicy: "no-referrer" }),
    text !== null && readerView(h, item, text, model),
    text !== null && item.state !== "trashed" && endOfPage(h, item, next)
  )
}

/** What's wrong with the page, or where its text is from, in one line with what can be done about it. */
const notice = (h: H, item: ItemDetail) => {
  const row = (text: string, ...buttons: ReadonlyArray<View.Content<ItemMessage>>) =>
    h.div.class("notice", "notice-row").attr("role", "status").children(h.p(text), h.div.class("notice-actions").children(...buttons))
  const wayback = () => Button(h, { element: h.button.key("wayback").class("button", "small", "quiet"), onPress: ItemMessage.ClickedWayback() }).children(t.fromWayback)
  if (item.state === "trashed") {
    return row(
      t.inTrash(dayOf(item.trashedAt ?? item.updatedAt)),
      Button(h, { element: h.button.key("restore").class("button", "small"), onPress: ItemMessage.ClickedRestore() }).children(strings.library.restore)
    )
  }
  if (item.fetchStatus === "failed") {
    return h.div.class("trouble").attrs({ role: "status", title: item.fetchError ?? "" }).children(
      h.p(t.fetchFailed),
      h.div.class("row-actions").children(
        Button(h, { element: h.button.key("again").class("button", "small"), onPress: ItemMessage.ClickedRefetch() }).children(icon(h, "refresh"), t.tryAgain),
        wayback()
      )
    )
  }
  if (item.fetchStatus === "ok" && item.archiveUrl !== null) {
    return row(t.waybackText, h.a.class("button", "small", "quiet").attrs({ href: item.archiveUrl, target: "_blank", rel: "noopener noreferrer" }).children(t.waybackOpen))
  }
  if (item.brokenAt !== null && item.fetchStatus !== "pending") {
    return item.snapshot === null
      ? row(t.linkBroken(exactTime(item.brokenAt)), wayback())
      : row(t.goneSaved, h.a.class("button", "small", "quiet").attrs({ href: fileUrl(item.snapshot.fileId), target: "_blank", rel: "noopener" }).children(t.openSnapshot))
  }
  return null
}

/** What usually comes after reading: file it away or keep it for later, and go on to the next one. */
const endOfPage = (h: H, item: ItemDetail, next: ItemList["items"][number] | undefined) =>
  h.footer.class("item-end").children(
    Button(h, { element: h.button.key("archive").class("button"), onPress: ItemMessage.ClickedArchive({ archived: item.state === "active" }) })
      .children(...(item.state === "active"
        ? [icon(h, "archive"), strings.library.archiveAction]
        : [icon(h, "archiveRestore"), strings.library.unarchive])),
    item.state === "active" &&
      Button(h, { element: h.button.key("later").class("button", "quiet"), onPress: ItemMessage.ClickedReadLater({ readLater: item.readLaterAt === null }) })
        .children(...(item.readLaterAt === null ? [icon(h, "later"), strings.library.readLater] : [icon(h, "bookCheck"), strings.library.markRead])),
    next !== undefined && h.a.class("item-next").attr("href", AppRoute.Item.href({ params: { id: next.id } })).children(
      h.span.children(t.next(next.title)),
      icon(h, "arrowRight")
    )
  )

/**
 * The page's text. Selecting some shows a button to highlight it; the
 * highlights are painted over the text without changing it.
 */
const readerView = (h: H, item: ItemDetail, content: string, model: Model) =>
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

/** Passages marked in the page, each with its note. Hidden when there are none. */
const highlightsSection = (h: H, item: ItemDetail, model: Model) =>
  item.highlights.length > 0 && h.section.class("detail-section").attr("aria-labelledby", "highlights-heading").children(
    h.h2.id("highlights-heading").children(t.highlights),
    h.ul.class("highlight-list").children(item.highlights.map((highlight) => {
      const editing = model.highlightNote?.id === highlight.id ? model.highlightNote : null
      return h.li.key(highlight.id).class("highlight-entry").children(
        h.blockquote.class("highlight-quote").children(h.mark(highlight.quote)),
        editing !== null
          ? h.form.class("highlight-note-form").on("submit", ItemMessage.SubmittedHighlightNote()).children(
            h.label.class("visually-hidden").attr("for", `note-${highlight.id}`).children(t.highlightNote),
            h.textarea.class("textarea", "highlight-note-input").id(`note-${highlight.id}`)
              .attrs({ placeholder: t.highlightNotePlaceholder, rows: "2" })
              .onMount(TakeFocus())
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
        editing === null && item.state !== "trashed" && h.div.class("highlight-actions").children(
          small(h, `note-${highlight.id}`, highlight.note === "" ? t.addNote : t.editNote, "comment", ItemMessage.ClickedEditHighlight({ id: highlight.id, note: highlight.note })),
          small(h, `remove-${highlight.id}`, t.removeHighlight, "x", ItemMessage.ClickedRemoveHighlight({ id: highlight.id }))
        )
      )
    }))
  )

const small = (h: H, key: string, label: string, name: IconName, message: ItemMessage) =>
  IconButton(h, { key, props: { label, icon: name, small: true }, onEmit: { Pressed: () => message } })

/** Under the title: the site, which opens the original, or what kind of thing it is, and a fact or two. */
const sourceLine = (h: H, item: ItemDetail, model: Model) => {
  const site = siteOf(item)
  const minutes = item.type === "link" ? readingMinutes(item.wordCount) : null
  return h.p.class("item-source").children(
    item.url !== null && site !== null
      ? h.a.attrs({ href: item.url, target: "_blank", rel: "noopener noreferrer", title: strings.library.openOriginal }).children(h.span(site), icon(h, "arrowUpRight"))
      : h.span(t.types[item.type]),
    minutes !== null && h.span(t.minutes(minutes)),
    item.state === "archived" && h.span(t.archived),
    item.type === "note" && item.state !== "trashed" && !noteOpen(item, model) &&
      h.button.class("text-button").attrs({ type: "button", "aria-keyshortcuts": "E" }).on("click", ItemMessage.ClickedEditNote()).children(t.editText),
    model.listening && h.button.class("text-button").attr("type", "button").on("click", ItemMessage.ClickedStopListening()).children(icon(h, "square"), t.stopListening)
  )
}

const titleBlock = (h: H, item: ItemDetail, model: Model) =>
  model.title === null
    ? h.h1.class("item-title").children(itemTitle(item))
    : h.form.class("title-form").on("submit", ItemMessage.SubmittedTitle()).children(
      h.label.class("visually-hidden").attr("for", "item-title").children(t.title),
      Input(h, {
        element: h.input.class("input", "title-input").id("item-title").onMount(TakeFocus()),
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

const row = <R>(h: H, label: string, content: View.Content<ItemMessage, R>, empty = false) =>
  h.div.class("detail", empty && "is-empty").children(h.dt(label), h.dd(content))

/** Everything known about the item and what was added to it. What's empty is one quiet word, or isn't there. */
const details = (h: H, item: ItemDetail, model: Model, related: ReadonlyArray<Item>) => [
  h.dl.class("detail-list").children(
    row(
      h,
      t.folder,
      item.state === "trashed"
        ? h.span(item.folderPath ?? t.none)
        : FolderPicker(h, {
          key: "folder",
          props: { value: item.folderId, label: t.folder, empty: t.none },
          onEmit: { Picked: ({ folderId }) => ItemMessage.ChangedFolder({ folderId }) }
        }),
      item.folderId === null
    ),
    (item.state !== "trashed" || item.tags.length > 0) && row(h, strings.library.tags, tagsSection(h, item)),
    item.state !== "trashed" && row(
      h,
      t.reminder,
      SelectMenu(h, {
        key: "reminder",
        props: {
          label: t.reminder,
          hideLabel: true,
          quiet: true,
          value: item.remindAt === null ? "none" : "current",
          items: [
            ...(item.remindAt === null ? [] : [{ value: "current", label: exactTime(item.remindAt) }]),
            { value: "none", label: item.remindAt === null ? t.noReminder : t.clearReminder },
            ...reminderChoices
          ]
        },
        onEmit: { Picked: ({ value }) => ItemMessage.PickedReminder({ value }) }
      }),
      item.remindAt === null
    )
  ),
  item.type !== "note" && (item.state !== "trashed" || item.note.trim() !== "") && noteSection(h, item, model),
  highlightsSection(h, item, model),
  summarySection(h, item),
  linkedFromSection(h, item.backlinks),
  relatedSection(h, related),
  h.p.class("detail-foot").attr("title", exactTime(item.savedAt)).children(
    item.type !== "note"
      ? t.savedOn(dayOf(item.savedAt))
      : dayOf(item.updatedAt) === dayOf(item.savedAt)
      ? t.writtenOn(dayOf(item.savedAt))
      : t.writtenChanged(dayOf(item.savedAt), dayOf(item.updatedAt))
  )
]

/** The details over the page: a sheet from the bottom on a phone, a panel from the side on a tablet. */
const detailsSheet = (h: H, item: ItemDetail, model: Model, related: ReadonlyArray<Item>, open: boolean) =>
  Drawer(h, {
    key: "details-sheet",
    props: { open, finalFocus: model.title === null, swipeDirection: model.phone ? "down" : "right", virtualKeyboard: model.phone },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => ItemMessage.ClosedSheet(),
      Settled: () => undefined,
      Snapped: () => undefined
    },
    view: (sheet) =>
      h.div.class("dialog-root").children(sheet.portal(h.div)?.children(
        sheet.backdrop(h.div.class("sheet-backdrop")),
        sheet.viewport(h.div.class("sheet-viewport")).children(
          sheet.popup(h.div.class("sheet", model.phone ? "from-bottom" : "from-side")).children(
            sheet.title(h.h2.class("visually-hidden")).children(t.details),
            model.phone && sheet.close(h.button.class("sheet-grab").attr("aria-label", t.hideDetails)),
            h.div.class("details-bar").children(
              actions(h, item, model),
              !model.phone && sheet.close(h.button.class("icon-button").attr("aria-label", t.hideDetails)).children(icon(h, "panelRight"))
            ),
            h.div.class("details-body").children(details(h, item, model, related))
          )
        )
      ))
  })

/** What the page says in short, or what an image shows. */
const summarySection = (h: H, item: ItemDetail) => {
  const text = item.summary ?? (item.type === "image" ? item.content?.split("\n\n")[0]?.trim() : undefined)
  return text !== undefined && text !== "" && h.section.class("detail-section").attr("aria-labelledby", "summary-heading").children(
    h.h2.id("summary-heading").children(item.type === "image" ? t.inImage : t.summary),
    h.p(text)
  )
}

const itemHrefs = {
  item: (id: string) => AppRoute.Item.href({ params: { id } }),
  search: (q: string) => AppRoute.Library.href({ search: { q } })
}

const otherItems = (
  h: H,
  id: string,
  title: string,
  items: ReadonlyArray<{ readonly id: string; readonly title: string; readonly hint: string }>
) =>
  items.length > 0 && h.section.class("detail-section").attr("aria-labelledby", id).children(
    h.h2.id(id).children(title),
    h.ul.class("related-list").children(items.map((item) =>
      h.li.key(item.id).children(
        h.a.class("related-link").attr("href", AppRoute.Item.href({ params: { id: item.id } })).children(
          h.span.class("related-title").children(item.title),
          h.span.class("related-site").children(item.hint)
        )
      )
    ))
  )

/** Items whose notes link here, with `[[Title]]` or a link to this page. Hidden when there are none. */
const linkedFromSection = (h: H, items: ReadonlyArray<LinkedItem>) =>
  otherItems(h, "linked-heading", t.linkedFrom, items.map((item) => ({
    id: item.id,
    title: item.title || item.url || strings.library.untitled,
    hint: t.types[item.type]
  })))

/** Other items about the same thing, as a short list of titles. Hidden when there are none. */
const relatedSection = (h: H, items: ReadonlyArray<Item>) =>
  otherItems(h, "related-heading", t.related, items.map((item) => ({ id: item.id, title: itemTitle(item), hint: siteOf(item) ?? t.types[item.type] })))

/** One of the actions on top of the details: an icon, with its name under it on a phone. */
const action = (h: H, model: Model, name: IconName, label: string, keys: ReadonlyArray<string>, on: boolean, message: ItemMessage) =>
  model.phone
    ? Button(h, { element: h.button.key(label).class("sheet-action", on && "is-on"), onPress: message }).children(icon(h, name), h.span(label))
    : IconButton(h, { key: label, props: { label, icon: name, keys, ...(on ? { className: "is-on" } : {}) }, onEmit: { Pressed: () => message } })

/** What people do with an item most, then the rest behind ⋯. One that's on is green. */
const actions = (h: H, item: ItemDetail, model: Model) =>
  h.div.class("item-actions").attrs({ role: "toolbar", "aria-label": t.actions }).children(
    item.state === "trashed" && action(h, model, "restore", strings.library.restore, [], false, ItemMessage.ClickedRestore()),
    item.state === "active" && action(
      h,
      model,
      item.readLaterAt === null ? "later" : "bookCheck",
      item.readLaterAt === null ? strings.library.readLater : strings.library.markRead,
      ["L"],
      item.readLaterAt !== null,
      ItemMessage.ClickedReadLater({ readLater: item.readLaterAt === null })
    ),
    item.state === "active" && action(h, model, "archive", strings.library.archiveAction, ["A"], false, ItemMessage.ClickedArchive({ archived: true })),
    item.state === "archived" && action(h, model, "archiveRestore", strings.library.unarchive, ["A"], true, ItemMessage.ClickedArchive({ archived: false })),
    item.state !== "trashed" && [
      action(h, model, "pin", item.pinnedAt === null ? strings.library.pin : strings.library.unpin, ["P"], item.pinnedAt !== null, ItemMessage.ClickedPin({ pinned: item.pinnedAt === null })),
      action(h, model, "share", strings.shareLinks.share, [], false, ItemMessage.OpenedShare())
    ],
    moreMenu(h, item, model)
  )

type MoreAction = {
  readonly value: string
  readonly label: string
  readonly icon: IconName
  readonly message?: ItemMessage
  readonly link?: { readonly href: string; readonly download?: string; readonly target?: string; readonly rel?: string }
}

/** What's done now and then: each runs a message or follows a link. */
const moreActions = (item: ItemDetail, model: Model): ReadonlyArray<MoreAction> => {
  const kept = item.state !== "trashed"
  return [
    ...(kept ? [{ value: "rename", label: t.rename, icon: "pencil" as const, message: ItemMessage.ClickedRename() }] : []),
    ...(item.type === "link" && item.content !== null && item.content !== "" && canSpeak()
      ? [model.listening
        ? { value: "listen", label: t.stopListening, icon: "square" as const, message: ItemMessage.ClickedStopListening() }
        : { value: "listen", label: t.listen, icon: "headphones" as const, message: ItemMessage.ClickedListen() }]
      : []),
    ...(item.file !== null
      ? [{ value: "download", label: t.download, icon: "download" as const, link: { href: fileUrl(item.file.id), download: item.file.name ?? "" } }]
      : []),
    ...(item.snapshot !== null
      ? [{ value: "snapshot", label: t.openSnapshot, icon: "fileText" as const, link: { href: fileUrl(item.snapshot.fileId), target: "_blank", rel: "noopener" } }]
      : []),
    ...(kept && item.type === "link"
      ? [
        { value: "cover", label: t.cover, icon: "image" as const, message: ItemMessage.OpenedCover() },
        { value: "refetch", label: t.refetch, icon: "refresh" as const, message: ItemMessage.ClickedRefetch() }
      ]
      : []),
    ...(kept ? [{ value: "trash", label: t.moveToTrash, icon: "trash" as const, message: ItemMessage.ClickedTrash() }] : [])
  ]
}

const moreMenu = (h: H, item: ItemDetail, model: Model) => {
  const list = moreActions(item, model)
  return list.length > 0 && Menu(h, {
    key: "more",
    // Renaming moves to the title, so the menu and the sheet don't take focus back.
    props: { open: model.menuOpen, finalFocus: model.title === null, items: list.map(({ value, label }) => ({ value, label })), side: "bottom", align: model.phone ? "end" : "start" },
    onEmit: {
      RequestedOpen: () => ItemMessage.OpenedMenu(),
      RequestedClose: () => ItemMessage.ClosedMenu(),
      Picked: ({ value }) => ItemMessage.PickedAction({ value }),
      Highlighted: () => undefined,
      RequestedQuery: () => undefined,
      Settled: () => undefined
    },
    view: (menu) =>
      h.div.class("dialog-root").children(
        menu.trigger({
          element: model.phone
            ? h.button.class("sheet-action")
            : h.button.class("icon-button").attrs({ "aria-label": strings.sidebar.more, title: strings.sidebar.more })
        }).children(icon(h, "ellipsis"), model.phone && h.span(strings.sidebar.more)),
        menu.positioner(h.div.class("menu-positioner")).children(
          menu.popup(h.div.class("menu")).children(
            list.map(({ value, label, icon: name, link }) =>
              link === undefined
                ? menu.item({ element: h.div.class("menu-item", value === "trash" && "danger"), value }).children(icon(h, name), label)
                : menu.linkItem({ element: h.a.class("menu-item").attrs(link), value, closeOnClick: true }).children(icon(h, name), label)
            )
          )
        )
      )
  })
}

/** Your tags and AI's in one row. AI's carry a sparkle and can be kept as yours. */
const tagsSection = (h: H, item: ItemDetail) =>
  h.ul.class("tag-list", "editable").attr("aria-label", strings.library.tags).children(
    item.tags.map((tag) =>
      h.li.key(tag.name).class("tag", tag.addedBy === "ai" ? "tag-ai" : "tag-person").children(
        tag.addedBy === "ai" && icon(h, "sparkles"),
        h.a.attr("href", AppRoute.Library.href({ search: { q: `tag:${tag.name}` } })).children(tag.name),
        item.state !== "trashed" && h.span.class("tag-tools").children(
          tag.addedBy === "ai" && h.button.class("tag-remove").attrs({ type: "button", "aria-label": t.keepTag(tag.name), title: t.keepTag(tag.name) })
            .on("click", ItemMessage.ClickedKeepTag({ name: tag.name })).children(icon(h, "check")),
          h.button.class("tag-remove").attrs({ type: "button", "aria-label": t.removeTag(tag.name) })
            .on("click", ItemMessage.ClickedRemoveTag({ name: tag.name })).children(icon(h, "x"))
        )
      )
    ),
    item.state !== "trashed" && h.li.key("add:").class("tag-add").children(TagAdder(h, {
      key: "tag-adder",
      props: { taken: item.tags.filter((tag) => tag.addedBy !== "ai").map((tag) => tag.name) },
      onEmit: { Added: ({ names }) => ItemMessage.AddedTags({ names }) }
    }))
  )

/** The editor shows while a note is being written, and until what was typed is saved or let go. */
const noteOpen = (item: ItemDetail, model: Model) => item.state !== "trashed" && (model.editingNote || (model.note !== null && model.note !== item.note))

/** A note without a first heading that says its title again, since the page already shows it. */
const withoutTitle = (item: ItemDetail) => {
  const heading = /^\s*#{1,6}[ \t]+(.+?)[ \t#]*(?:\n|$)/.exec(item.note)
  return heading !== null && heading[1] === itemTitle(item) ? item.note.slice(heading[0].length) : item.note
}

/**
 * The note as it reads, and its editor once it's clicked. A note item's note
 * is the page itself; another item's sits in its details.
 */
const noteSection = (h: H, item: ItemDetail, model: Model) => {
  const isPage = item.type === "note"
  const open = noteOpen(item, model)
  const text = model.note ?? item.note
  return h.section.class(isPage ? "note-page" : "detail-section", "note-section").attr("aria-label", t.note).children(
    !isPage && h.div.class("section-head").children(
      h.h2(t.note),
      !open && item.note !== "" && item.state !== "trashed" && small(h, "edit-note", t.editNote, "pencil", ItemMessage.ClickedEditNote())
    ),
    open
      ? h.div.class("note-editor").children(
        h.label.class("visually-hidden").attr("for", "note-editor").children(t.note),
        h.textarea.class("textarea").id("note-editor").attrs({ placeholder: t.notePlaceholder, rows: "3", autofocus: "" })
          .onMount(TakeFocus())
          .value(text)
          .on("input", ({ value }) => ItemMessage.UpdatedNote({ value }))
          .on("keydown", HtmlKeyboard.shortcuts([
            { key: "Enter", mod: true, message: ItemMessage.ClickedSaveNote(), whileTyping: true },
            { key: "s", mod: true, message: ItemMessage.ClickedSaveNote(), whileTyping: true }
          ])),
        h.div.class("note-actions").children(
          h.span.class("note-hint").children(t.linkHint),
          Button(h, { element: h.button.key("discard").class("button", "quiet", "small"), onPress: ItemMessage.ClickedDiscardNote() }).children(t.discard),
          Button(h, { element: h.button.key("save").class("button", "primary", "small"), onPress: ItemMessage.ClickedSaveNote() }).children(t.save)
        )
      )
      : item.note.trim() === ""
      ? item.state !== "trashed" && h.button.class("note-empty").attr("type", "button").on("click", ItemMessage.ClickedEditNote()).children(t.addNote)
      : h.div.class("note-text").onMount(EditOnClick().pipe(Mount.map(() => ItemMessage.ClickedEditNote())))
        .children(markdownView(h, withItemLinks(isPage ? withoutTitle(item) : item.note, item.links, itemHrefs)))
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
