import type { Folder, Item } from "@aruvi/api/domain/Item"
import { parseSearch, removeFilter, setFilter } from "@aruvi/api/domain/SearchQuery"
import { ByteSize, Effect, Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Head, Router, UiSchema, type View } from "effect/ui"
import { Html, HtmlSubscription } from "effect/ui/html"
import { FileDrop, VirtualList } from "effect/ui/kit"
import { segmented } from "../components/Controls.ts"
import { icon } from "../components/Icons.ts"
import { itemCard, itemRow } from "../components/ItemViews.ts"
import { AppRoute } from "../routes.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import {
  CreateFolder,
  DeleteForever,
  EmptyTrash,
  RestoreItems,
  TrashItems,
  UpdateItems,
  UpdateSettings,
  UploadFiles
} from "../services/Commands.ts"
import { GetSettings, ListFolders, SearchItems } from "../services/Library.ts"
import { strings } from "../strings.ts"

const t = strings.library

export const LibraryRoute = AppRoute.subset(["Library", "Folder", "Later", "Archive", "Trash"])
export type LibraryRoute = typeof LibraryRoute.Type

const AppNavigation = Router.navigable(AppRoute)

export const PaletteMode = Schema.Literals(["all", "move", "tag"])
export type PaletteMode = typeof PaletteMode.Type

const LibraryEvents = UiSchema.TaggedEnum({
  SelectionChanged: { ids: Schema.Array(Schema.String) },
  RequestedPalette: { mode: PaletteMode }
})

const BulkAction = Schema.Literals(["readLater", "markRead", "archive", "unarchive", "trash", "restore", "deleteForever", "move", "tag"])

const LibraryMessage = UiSchema.TaggedEnum({
  UpdatedSearch: { text: Schema.String },
  ClickedRemoveFilter: { key: Schema.String, value: Schema.String },
  ClickedTypeFilter: { type: Schema.NullOr(Schema.Literals(["link", "note", "image", "pdf"])) },
  ClickedView: { mode: Schema.Literals(["grid", "list"]) },
  Scrolled: { last: Schema.Finite },
  ClickedItem: { id: Schema.String, shift: Schema.Boolean, toggle: Schema.Boolean },
  ToggledItem: { id: Schema.String },
  FocusedItem: { id: Schema.String },
  PressedMove: { by: Schema.Finite },
  PressedOpen: {},
  PressedEdit: {},
  PressedSelect: {},
  PressedTrash: {},
  PressedPalette: { mode: PaletteMode },
  PressedEscape: {},
  PressedSearch: {},
  ClickedBulk: { action: BulkAction },
  ClickedClearSelection: {},
  ClickedEmptyTrash: {},
  ClickedSaveSmartFolder: {},
  CreatedSmartFolder: { id: Schema.NullOr(Schema.String) },
  PickedFiles: { files: Schema.Array(Schema.instanceOf(File)) },
  RejectedFiles: { reason: Schema.String }
})
type LibraryMessage = typeof LibraryMessage.Type

/** Moves focus to an item once it's drawn. */
class FocusItem extends Command.Service<FocusItem>()("aruvi/FocusItem", { args: { id: Schema.String } }) {
  static readonly layer = this.toLayer(({ id }) =>
    Effect.promise(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))).pipe(
      Effect.andThen(Effect.sync(() => {
        const element = document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(id)}"]`)
        element?.focus({ preventScroll: false })
      }))
    )
  )
}

class Notify extends Command.Service<Notify>()("aruvi/Notify", { args: { message: Schema.String } }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const changes = yield* ChangeLog
    return ({ message }) => changes.notify(message, "error")
  }))
}

class FocusSearch extends Command.Service<FocusSearch>()("aruvi/FocusSearch", {}) {
  static readonly layer = this.toLayer(() =>
    Effect.sync(() => {
      const input = document.getElementById("library-search") as HTMLInputElement | null
      input?.focus()
      input?.select()
    })
  )
}

const scopeOf = (route: LibraryRoute) =>
  route._tag === "Folder"
    ? { folder: route.params.id, state: "active" as const, viewKey: route.params.id }
    : route._tag === "Later"
    ? { folder: null, state: "active" as const, viewKey: "later" }
    : route._tag === "Archive"
    ? { folder: null, state: "archived" as const, viewKey: "archive" }
    : route._tag === "Trash"
    ? { folder: null, state: "trashed" as const, viewKey: "trash" }
    : { folder: null, state: "active" as const, viewKey: "all" }

const queryOf = (route: LibraryRoute) => route.search.q ?? ""

export const LibraryPage = Html.component({
  name: "LibraryPage",
  props: Schema.Struct({ route: LibraryRoute }),
  model: Schema.Struct({
    selected: Schema.Array(Schema.String),
    focused: Schema.NullOr(Schema.String),
    anchor: Schema.NullOr(Schema.String),
    scrollRequest: Schema.Finite
  }),
  message: LibraryMessage,
  events: LibraryEvents,
  queries: {
    items: {
      query: SearchItems,
      debounce: "200 millis",
      args: ({ props }) => {
        const { folder, state } = scopeOf(props.route)
        // Read later is the library filtered to the queue, so search and filters work there too.
        const q = queryOf(props.route)
        return { q: props.route._tag === "Later" ? `is:later ${q}`.trim() : q, folder, state }
      }
    },
    folders: { query: ListFolders, args: () => ({}) },
    settings: { query: GetSettings, args: () => ({}) }
  }
}).make({
  init: () => ({ selected: [], focused: null, anchor: null, scrollRequest: 0 }),
  update: ($, message) => {
    const items: ReadonlyArray<Item> = AsyncResult.isSuccess($.queries.items) ? $.queries.items.value.items : []
    const ids = items.map((item) => item.id)
    const select = (selected: ReadonlyArray<string>) =>
      $.evolve({ selected }).emit(LibraryEvents.SelectionChanged({ ids: selected }))
    // Actions apply to the selection, or to the focused item when nothing is selected.
    const targets = $.model.selected.length > 0 ? $.model.selected : $.model.focused === null ? [] : [$.model.focused]
    const trashView = $.props.route._tag === "Trash"

    return LibraryMessage.match(message, {
      UpdatedSearch: ({ text }) =>
        $.run(Router.patchSearch(AppRoute, $.props.route, { q: text === "" ? undefined : text }).pipe(Command.asNoop)),
      ClickedRemoveFilter: ({ key, value }) => {
        const next = removeFilter(queryOf($.props.route), key, value)
        return $.run(Router.patchSearch(AppRoute, $.props.route, { q: next === "" ? undefined : next }).pipe(Command.asNoop))
      },
      ClickedTypeFilter: ({ type }) => {
        const next = setFilter(queryOf($.props.route), "type", type ?? undefined).trim()
        return $.run(Router.patchSearch(AppRoute, $.props.route, { q: next === "" ? undefined : next }).pipe(Command.asNoop))
      },
      ClickedView: ({ mode }) =>
        $.run(UpdateSettings.make({ patch: { view: { scope: scopeOf($.props.route).viewKey, mode } } })),
      Scrolled: ({ last }) => {
        const result = $.queries.items
        return AsyncResult.isSuccess(result) && result.value.more._tag === "Available" && last >= result.value.items.length - 12
          ? $.loadMore("items")
          : $.model
      },
      ClickedItem: ({ id, shift, toggle }) => {
        if (shift && $.model.anchor !== null) {
          const from = ids.indexOf($.model.anchor)
          const to = ids.indexOf(id)
          if (from >= 0 && to >= 0) {
            const range = ids.slice(Math.min(from, to), Math.max(from, to) + 1)
            return select([...new Set([...$.model.selected, ...range])])
          }
        }
        const has = $.model.selected.includes(id)
        return toggle || shift
          ? select(has ? $.model.selected.filter((x) => x !== id) : [...$.model.selected, id])
          : $.model
      },
      ToggledItem: ({ id }) => {
        const has = $.model.selected.includes(id)
        return select(has ? $.model.selected.filter((x) => x !== id) : [...$.model.selected, id])
      },
      FocusedItem: ({ id }) => $.model.focused === id ? $.model : $.evolve({ focused: id, anchor: $.model.anchor ?? id }),
      PressedMove: ({ by }) => {
        if (ids.length === 0) return $.model
        const current = $.model.focused === null ? -1 : ids.indexOf($.model.focused)
        const next = ids[Math.min(Math.max(current + by, 0), ids.length - 1)]!
        return $.evolve({ focused: next, anchor: next, scrollRequest: (n) => n + 1 }).run(FocusItem.make({ id: next }))
      },
      PressedOpen: () =>
        $.model.focused === null ? $.model : $.run(AppNavigation.Item.push({ params: { id: $.model.focused } }).pipe(Command.asNoop)),
      PressedEdit: () =>
        $.model.focused === null
          ? $.model
          : $.run(AppNavigation.Item.push({ params: { id: $.model.focused }, search: { edit: "note" } }).pipe(Command.asNoop)),
      PressedSelect: () => {
        const id = $.model.focused
        if (id === null) return $.model
        return select($.model.selected.includes(id) ? $.model.selected.filter((x) => x !== id) : [...$.model.selected, id])
      },
      PressedTrash: () =>
        targets.length === 0
          ? $.model
          : select([]).run((trashView ? DeleteForever : TrashItems).make({ ids: targets }).pipe(Command.asNoop)),
      PressedPalette: ({ mode }) =>
        mode !== "all" && targets.length === 0
          ? $.model
          : $.emit(LibraryEvents.SelectionChanged({ ids: targets }), LibraryEvents.RequestedPalette({ mode })),
      PressedEscape: () => $.model.selected.length === 0 ? $.model : select([]),
      PressedSearch: () => $.run(FocusSearch.make()),
      ClickedBulk: ({ action }) => {
        if (targets.length === 0) return $.model
        switch (action) {
          case "readLater":
          case "markRead":
            return select([]).run(UpdateItems.make({ ids: targets, patch: { readLater: action === "readLater" } }).pipe(Command.asNoop))
          case "archive":
          case "unarchive":
            return select([]).run(UpdateItems.make({ ids: targets, patch: { archived: action === "archive" } }).pipe(Command.asNoop))
          case "trash":
            return select([]).run(TrashItems.make({ ids: targets }).pipe(Command.asNoop))
          case "restore":
            return select([]).run(RestoreItems.make({ ids: targets }).pipe(Command.asNoop))
          case "deleteForever":
            return select([]).run(DeleteForever.make({ ids: targets }).pipe(Command.asNoop))
          case "move":
          case "tag":
            return $.emit(LibraryEvents.SelectionChanged({ ids: targets }), LibraryEvents.RequestedPalette({ mode: action }))
        }
      },
      ClickedClearSelection: () => select([]),
      ClickedEmptyTrash: () => $.run(EmptyTrash.make().pipe(Command.asNoop)),
      // The search becomes the smart folder's name too; it can be renamed from the sidebar.
      ClickedSaveSmartFolder: () => {
        const query = queryOf($.props.route).trim()
        if (query === "") return $.model
        // A name no top-level folder has yet, so saving never runs into one.
        const folders = AsyncResult.isSuccess($.queries.folders) ? $.queries.folders.value : []
        const taken = new Set(folders.filter((f) => f.parentId === null).map((f) => f.name.toLowerCase()))
        const base = query.replaceAll("/", " ").slice(0, 90)
        let name = base
        for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`
        return $.run(
          CreateFolder.make({ name, parentId: null, query }).pipe(
            Command.map((id) => LibraryMessage.CreatedSmartFolder({ id }))
          )
        )
      },
      CreatedSmartFolder: ({ id }) =>
        id === null ? $.model : $.run(AppNavigation.Folder.push({ params: { id }, search: {} }).pipe(Command.asNoop)),
      PickedFiles: ({ files }) =>
        $.run(UploadFiles.make({ files, folderId: scopeOf($.props.route).folder }).pipe(Command.asNoop)),
      RejectedFiles: ({ reason }) => $.run(Notify.make({ message: strings.upload.rejected[reason] ?? strings.errors.generic }))
    })
  },
  subscriptions: ({ model }) => [
    HtmlSubscription.keySequences([
      { key: "j", message: LibraryMessage.PressedMove({ by: 1 }) },
      { key: "k", message: LibraryMessage.PressedMove({ by: -1 }) },
      { key: "ArrowDown", message: LibraryMessage.PressedMove({ by: 1 }) },
      { key: "ArrowUp", message: LibraryMessage.PressedMove({ by: -1 }) },
      { key: "o", message: LibraryMessage.PressedOpen() },
      { key: "e", message: LibraryMessage.PressedEdit() },
      { key: "x", message: LibraryMessage.PressedSelect() },
      { key: "#", message: LibraryMessage.PressedTrash() },
      { key: "t", message: LibraryMessage.PressedPalette({ mode: "tag" }) },
      { key: "m", message: LibraryMessage.PressedPalette({ mode: "move" }) },
      { key: "/", message: LibraryMessage.PressedSearch() },
      ...(model.selected.length > 0 ? [{ key: "Escape", message: LibraryMessage.PressedEscape() }] : [])
    ])
  ],
  head: ($) => [Head.title(titleOf($.props.route, AsyncResult.isSuccess($.queries.folders) ? $.queries.folders.value : []))],
  view: (h, model) => {
    const route = h.props.route
    const folders = AsyncResult.isSuccess(h.queries.folders) ? h.queries.folders.value : []
    const settings = AsyncResult.isSuccess(h.queries.settings) ? h.queries.settings.value : undefined
    const mode = settings?.views[scopeOf(route).viewKey] ?? "grid"
    const q = queryOf(route)
    const smart = smartFolderOf(route, folders)
    const canUpload = route._tag === "Library" || (route._tag === "Folder" && smart === undefined)
    return FileDrop(h, {
      props: { accept: ["image/*", "application/pdf"], multiple: true, maxSize: ByteSize.mebibytes(50), disabled: !canUpload },
      onEmit: {
        Picked: ({ files }) => LibraryMessage.PickedFiles({ files }),
        Rejected: ({ reason }) => LibraryMessage.RejectedFiles({ reason })
      },
      view: (drop) => drop.root(h.section.class("library").attr("aria-labelledby", "library-title")).children(
      h.div.class("drop-hint").attr("aria-hidden", "true").children(icon(h, "upload"), t.dropHere),
      toolbar(h, route, folders, q, mode, canUpload ? drop.trigger(h.button.class("button", "small")).children(icon(h, "upload"), strings.upload.button) : null),
      smart !== undefined && h.p.class("muted", "smart-query").children(icon(h, "folderSearch"), t.smartQuery(smart)),
      typeFilters(h, q),
      filterChips(h, q, route._tag === "Library"),
      model.selected.length > 0 && bulkBar(h, route, model.selected.length),
      AsyncResult.match(h.queries.items, {
        onInitial: () => h.p.class("muted", "pad").attr("aria-busy", "true").children(strings.loading),
        onFailure: () => h.p.class("notice", "error").attr("role", "alert").children(strings.errors.generic),
        onSuccess: ({ value, waiting }) =>
          value.items.length === 0
            ? emptyState(h, route, q, smart !== undefined)
            : results(h, value.items, value.more._tag === "Available", model, mode, waiting, `${route._tag}:${q}`)
      })
    )
    })
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(
      SearchItems.layer,
      ListFolders.layer,
      CreateFolder.layer,
      GetSettings.layer,
      UpdateItems.layer,
      TrashItems.layer,
      RestoreItems.layer,
      DeleteForever.layer,
      EmptyTrash.layer,
      UpdateSettings.layer,
      UploadFiles.layer,
      Notify.layer,
      FocusItem.layer,
      FocusSearch.layer
    ).pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))
  )
)

type H = Html.H<LibraryMessage>

/** The search a smart folder shows, when the route is one. */
const smartFolderOf = (route: LibraryRoute, folders: ReadonlyArray<Folder>) =>
  route._tag === "Folder" ? folders.find((f) => f.id === route.params.id)?.query ?? undefined : undefined

const titleOf = (route: LibraryRoute, folders: ReadonlyArray<{ id: string; name: string }>) =>
  route._tag === "Folder"
    ? folders.find((f) => f.id === route.params.id)?.name ?? t.folders
    : route._tag === "Later"
    ? t.later
    : route._tag === "Archive"
    ? t.archive
    : route._tag === "Trash"
    ? t.trash
    : t.everything

const toolbar = (h: H, route: LibraryRoute, folders: ReadonlyArray<{ id: string; name: string }>, q: string, mode: "grid" | "list", upload: View.Input<LibraryMessage, never>) =>
  h.header.class("library-header").children(
    h.h1.id("library-title").children(titleOf(route, folders)),
    h.div.class("toolbar").children(
      h.div.class("search-box").children(
        icon(h, "search"),
        h.label.class("visually-hidden").attr("for", "library-search").children(t.searchLabel),
        h.input.class("input", "search-input").id("library-search").attrs({
          type: "search",
          placeholder: t.searchPlaceholder,
          autocomplete: "off",
          spellcheck: "false"
        }).value(q).on("input", ({ value }) => LibraryMessage.UpdatedSearch({ text: value }))
      ),
      upload,
      // Pressing the view that is already on keeps it.
      segmented(h, {
        key: "view",
        label: t.view,
        value: mode,
        iconsOnly: true,
        options: [{ value: "grid", label: t.grid, icon: "grid" }, { value: "list", label: t.list, icon: "list" }],
        onPick: (picked) => picked === null ? undefined : LibraryMessage.ClickedView({ mode: picked })
      }),
      route._tag === "Trash" && h.button.class("button", "danger", "small").on("click", LibraryMessage.ClickedEmptyTrash())
        .children(t.emptyTrashButton)
    )
  )

const typeFilters = (h: H, q: string) => {
  const current = parseSearch(q).types
  const only = current.length === 0 ? "all" : current.length === 1 ? current[0]! : null
  // Pressing the type that is on shows every type again.
  return segmented(h, {
    key: "types",
    label: t.filterByType,
    className: "type-filters",
    value: only,
    options: [
      { value: "all", label: t.allTypes },
      { value: "link", label: t.typesPlural.link },
      { value: "note", label: t.typesPlural.note },
      { value: "image", label: t.typesPlural.image },
      { value: "pdf", label: t.typesPlural.pdf }
    ],
    onPick: (picked) =>
      picked === "all" ? LibraryMessage.ClickedTypeFilter({ type: null })
      : picked === null ? (only === "all" ? undefined : LibraryMessage.ClickedTypeFilter({ type: null }))
      : LibraryMessage.ClickedTypeFilter({ type: picked })
  })
}

const filterChips = (h: H, q: string, canSave: boolean) => {
  const save = canSave && q.trim() !== "" &&
    h.button.class("button", "quiet", "small", "save-search").attr("type", "button").on("click", LibraryMessage.ClickedSaveSmartFolder())
      .children(icon(h, "folderSearch"), t.saveSmartFolder)
  const filters = parseSearch(q)
  const chips: Array<[string, string]> = [
    ...filters.tags.map((v): [string, string] => ["tag", v]),
    ...filters.folders.map((v): [string, string] => ["folder", v]),
    ...filters.sites.map((v): [string, string] => ["site", v])
  ]
  const before = /before:(\S+)/i.exec(q)?.[1]
  const after = /after:(\S+)/i.exec(q)?.[1]
  if (before !== undefined) chips.push(["before", before])
  if (after !== undefined) chips.push(["after", after])
  if (filters.state !== undefined) chips.push(["is", filters.state])
  if (chips.length === 0) return save || null
  return h.ul.class("tag-list").attr("aria-label", "Filters").children(
    chips.map(([key, value]) =>
      h.li.key(`${key}:${value}`).class("tag").children(
        h.span(`${key}: ${value}`),
        h.button.class("tag-remove").attrs({ type: "button", "aria-label": `Remove ${key} ${value}` })
          .on("click", LibraryMessage.ClickedRemoveFilter({ key, value })).children(icon(h, "x"))
      )
    ),
    save && h.li.key("save").children(save)
  )
}

const bulkBar = (h: H, route: LibraryRoute, count: number) => {
  const button = (action: typeof BulkAction.Type, label: string, extra?: string) =>
    h.button.class("button", "small", ...(extra === undefined ? [] : [extra])).attr("type", "button")
      .on("click", LibraryMessage.ClickedBulk({ action })).children(label)
  return h.div.class("bulk-bar").attrs({ role: "toolbar", "aria-label": t.selected(count) }).children(
    h.span.class("bulk-count").attr("aria-live", "polite").children(t.selected(count)),
    route._tag === "Trash"
      ? [button("restore", t.restore), button("deleteForever", t.deleteForever, "danger")]
      : [
        button("move", t.move),
        button("tag", t.tag),
        route._tag === "Later" ? button("markRead", t.markRead) : route._tag !== "Archive" && button("readLater", t.readLater),
        route._tag === "Archive" ? button("unarchive", t.unarchive) : button("archive", t.archiveAction),
        button("trash", t.trashAction, "danger")
      ],
    h.button.class("button", "quiet", "small").attr("type", "button").on("click", LibraryMessage.ClickedClearSelection())
      .children(t.clearSelection)
  )
}

const emptyState = (h: H, route: LibraryRoute, q: string, smart: boolean) => {
  if (q !== "") return h.p.class("empty").children(t.noResults)
  if (smart) return h.p.class("empty").children(t.emptySmartFolder)
  switch (route._tag) {
    case "Folder":
      return h.p.class("empty").children(t.emptyFolder)
    case "Later":
      return h.p.class("empty").children(t.emptyLater)
    case "Archive":
      return h.p.class("empty").children(t.emptyArchive)
    case "Trash":
      return h.p.class("empty").children(t.emptyTrash)
    case "Library":
      // The add page takes links, notes, images and PDFs, so one button covers a first save.
      return h.div.class("empty").children(
        h.h2(t.empty.title),
        h.a.class("button", "primary").attr("href", AppRoute.Add.href()).children(icon(h, "plus"), t.empty.action)
      )
  }
}

const results = (
  h: H,
  items: ReadonlyArray<Item>,
  hasMore: boolean,
  model: { readonly selected: ReadonlyArray<string>; readonly focused: string | null; readonly scrollRequest: number },
  mode: "grid" | "list",
  waiting: boolean,
  dataset: string
) => {
  const selected = new Set(model.selected)
  const focusedIndex = model.focused === null ? -1 : items.findIndex((item) => item.id === model.focused)
  return VirtualList(h, {
    props: {
      keys: items.map((item) => item.id),
      itemSize: mode === "grid" ? 280 : 72,
      initialCount: 24,
      overscan: 8,
      dataset: `${dataset}:${mode}`,
      setSize: hasMore ? -1 : items.length,
      scrollContainer: { selector: "#main" },
      ...(focusedIndex >= 0 ? { scrollTo: { target: { _tag: "Index", index: focusedIndex }, align: "nearest", id: model.scrollRequest } } : {})
    },
    onEmit: { Scrolled: ({ last }) => LibraryMessage.Scrolled({ last }) },
    view: (list) =>
      list.list(h.ul.class(mode === "grid" ? "item-grid" : "item-list").attrs({ "aria-label": "Items", "aria-busy": `${waiting}` })).children(
        list.items.map((index) => {
          const item = items[index]!
          const isSelected = selected.has(item.id)
          return list.item({
            element: h.li.key(item.id).class("item", isSelected ? "selected" : "").attrs({
              "data-item-id": item.id,
              tabindex: item.id === model.focused || (model.focused === null && index === 0) ? "0" : "-1",
              "data-focused": `${item.id === model.focused}`
            })
              .on("focus", LibraryMessage.FocusedItem({ id: item.id }))
              .on("click", ({ shift, meta, ctrl }) =>
                shift || meta || ctrl ? LibraryMessage.ClickedItem({ id: item.id, shift, toggle: meta || ctrl }) : undefined, { preventDefault: true }),
            index
          }).children(
            h.button.class("select-box").attrs({
              type: "button",
              "aria-label": `${t.selectItem} ${item.title || item.url || t.untitled}`,
              "aria-pressed": `${isSelected}`,
              tabindex: "-1"
            }).on("click", LibraryMessage.ToggledItem({ id: item.id })).children(icon(h, isSelected ? "squareCheck" : "square")),
            mode === "grid" ? itemCard(h, item) : itemRow(h, item)
          )
        })
      )
  })
}
