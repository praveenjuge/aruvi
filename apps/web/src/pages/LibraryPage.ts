import { type Folder, type Item, ItemSort } from "@aruvi/api/domain/Item"
import type { UserSettingsData } from "@aruvi/api/domain/UserSettings"
import { parseSearch, removeFilter, setFilter } from "@aruvi/api/domain/SearchQuery"
import { Effect, Layer, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Head, Router, UiSchema, type View } from "effect/ui"
import { Html, HtmlSubscription } from "effect/ui/html"
import { Button, ContextMenu, Input, Toggle, Toolbar, VirtualList } from "effect/ui/kit"
import { appBar } from "../components/AppBar.ts"
import { emptyState } from "../components/EmptyState.ts"
import { DragType, encodeDraggedItems } from "../components/Folders.ts"
import { icon, type IconName } from "../components/Icons.ts"
import { itemCard, itemRow, itemTitle } from "../components/ItemViews.ts"
import { SelectMenu } from "../components/SelectMenu.ts"
import { ShareDialog } from "../components/ShareDialog.ts"
import { IconButton, IconToggle } from "../components/Tooltip.ts"
import { AppRoute } from "../routes.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import {
  CopyText,
  CreateFolder,
  DeleteForever,
  EmptyTrash,
  RefetchItems,
  RestoreItems,
  TrashItems,
  UpdateItems,
  UpdateSettings
} from "../services/Commands.ts"
import { ItemPreview, OpenedFrom } from "../services/ItemPreview.ts"
import { GetSettings, ListFolders, SearchItems } from "../services/Library.ts"
import { strings } from "../strings.ts"

const t = strings.library

export const LibraryRoute = AppRoute.subset(["Library", "Folder", "Pinned", "Later", "Archive", "Trash"])
export type LibraryRoute = typeof LibraryRoute.Type

const AppNavigation = Router.navigable(AppRoute)

export const PaletteMode = Schema.Literals(["all", "move", "tag"])
export type PaletteMode = typeof PaletteMode.Type

const LibraryEvents = UiSchema.TaggedEnum({
  SelectionChanged: { ids: Schema.Array(Schema.String) },
  RequestedPalette: { mode: PaletteMode }
})

const BulkAction = Schema.Literals(["pin", "unpin", "readLater", "markRead", "archive", "unarchive", "trash", "restore", "deleteForever", "refetch", "move", "tag"])

const LibraryMessage = UiSchema.TaggedEnum({
  UpdatedSearch: { text: Schema.String },
  ClickedRemoveFilter: { key: Schema.String, value: Schema.String },
  ClickedTypeFilter: { type: Schema.NullOr(Schema.Literals(["link", "note", "image", "pdf"])) },
  ClickedView: { mode: Schema.Literals(["grid", "list"]) },
  PickedSort: { value: Schema.String },
  Scrolled: { last: Schema.Finite },
  ClickedItem: { id: Schema.String, shift: Schema.Boolean, toggle: Schema.Boolean },
  ToggledItem: { id: Schema.String },
  FocusedItem: { id: Schema.String },
  PressedItem: { id: Schema.String },
  PressedMove: { by: Schema.Finite },
  PressedOpen: {},
  PressedEdit: {},
  PressedSelect: {},
  PressedSelectAll: {},
  ClickedSelectAll: {},
  ReceivedAllIds: { ids: Schema.Array(Schema.String) },
  DroppedItems: {},
  PressedTrash: {},
  PressedPalette: { mode: PaletteMode },
  PressedEscape: {},
  PressedSearch: {},
  ClickedBulk: { action: BulkAction },
  OpenedItemMenu: { triggerId: Schema.NullOr(Schema.String) },
  ClosedItemMenu: {},
  PickedItemAction: { value: Schema.String },
  ClickedClearSelection: {},
  ClickedEmptyTrash: {},
  OpenedShare: {},
  ClosedShare: {},
  ClickedSaveSmartFolder: {},
  CreatedSmartFolder: { id: Schema.NullOr(Schema.String) }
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

/** Every id the list matches, in its order, for selecting all of them. A failure says so and finds none. */
class ListItemIds extends Command.Service<ListItemIds>()("aruvi/ListItemIds", {
  args: { q: Schema.String, folder: Schema.NullOr(Schema.String), state: Schema.Literals(["active", "archived", "trashed"]), sort: Schema.NullOr(ItemSort) },
  success: Schema.Array(Schema.String)
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ q, folder, state, sort }) =>
      api.items.ids({ query: { q, state, ...(folder === null ? {} : { folder }), ...(sort === null ? {} : { sort }) } }).pipe(
        Effect.map(({ ids }) => ids),
        Effect.catch(() => changes.notify(strings.errors.generic, "error").pipe(Effect.as([])))
      )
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
    : route._tag === "Pinned"
    ? { folder: null, state: "active" as const, viewKey: "pinned" }
    : route._tag === "Later"
    ? { folder: null, state: "active" as const, viewKey: "later" }
    : route._tag === "Archive"
    ? { folder: null, state: "archived" as const, viewKey: "archive" }
    : route._tag === "Trash"
    ? { folder: null, state: "trashed" as const, viewKey: "trash" }
    : { folder: null, state: "active" as const, viewKey: "all" }

const queryOf = (route: LibraryRoute) => route.search.q ?? ""

/** The view's remembered order, or `null` for the default: newest first, and best match for words. */
const sortOf = (route: LibraryRoute, settings: UserSettingsData | undefined): ItemSort | null =>
  settings?.sorts[scopeOf(route).viewKey] ?? null

/** What the server is asked: Pinned and Read later are the library filtered, so search and filters work there too. */
const searchOf = (route: LibraryRoute) => {
  const q = queryOf(route)
  return route._tag === "Later" ? `is:later ${q}`.trim() : route._tag === "Pinned" ? `is:pinned ${q}`.trim() : q
}

/**
 * Narrows the items on screen to what's typed while the server search runs,
 * by the words, types and tags it can check here. The server's answer, which
 * also reads page text and stems words, replaces it a moment later.
 */
const matchesLocally = (q: string) => {
  const filters = parseSearch(q)
  const words = filters.words.map((word) => word.replaceAll('"', "").toLowerCase()).filter((word) => word !== "")
  return (item: Item) => {
    const { not } = filters
    if (filters.types.length > 0 && !filters.types.includes(item.type)) return false
    if (not.types.includes(item.type)) return false
    if (filters.tags.some((tag) => !item.tags.some((t) => t.name === tag))) return false
    if (not.tags.some((tag) => item.tags.some((t) => t.name === tag))) return false
    if ((filters.later || not.later) && (item.readLaterAt === null) === filters.later) return false
    if ((filters.pinned || not.pinned) && (item.pinnedAt === null) === filters.pinned) return false
    if ((filters.untagged || not.untagged) && (item.tags.length > 0) === filters.untagged) return false
    if ((filters.unfiled || not.unfiled) && (item.folderId !== null) === filters.unfiled) return false
    if (words.length === 0) return true
    const text = [item.title, item.note, item.summary ?? "", item.url ?? "", item.siteName ?? "", ...item.tags.map((t) => t.name)]
      .join(" ")
      .toLowerCase()
    return words.every((word) => text.includes(word))
  }
}

export const LibraryPage = Html.component({
  name: "LibraryPage",
  props: Schema.Struct({ route: LibraryRoute }),
  model: Schema.Struct({
    selected: Schema.Array(Schema.String),
    focused: Schema.NullOr(Schema.String),
    anchor: Schema.NullOr(Schema.String),
    scrollRequest: Schema.Finite,
    /** The right-click menu: whether it's open and the items it acts on. */
    menuOpen: Schema.Boolean,
    menuFor: Schema.Array(Schema.String),
    shareOpen: Schema.Boolean
  }),
  message: LibraryMessage,
  events: LibraryEvents,
  queries: {
    items: {
      query: SearchItems,
      debounce: "200 millis",
      // Waits for the settings, so a view opens in its own order without loading twice.
      args: ({ queries, props }) => {
        if (!AsyncResult.isSuccess(queries.settings)) return undefined
        const { folder, state } = scopeOf(props.route)
        return { q: searchOf(props.route), folder, state, sort: sortOf(props.route, queries.settings.value) }
      }
    },
    folders: { query: ListFolders, args: () => ({}) },
    settings: { query: GetSettings, args: () => ({}) }
  }
}).make({
  init: () => ({ selected: [], focused: null, anchor: null, scrollRequest: 0, menuOpen: false, menuFor: [], shareOpen: false }),
  update: ($, message) => {
    const items: ReadonlyArray<Item> = AsyncResult.isSuccess($.queries.items) ? $.queries.items.value.items : []
    const ids = items.map((item) => item.id)
    const select = (selected: ReadonlyArray<string>) =>
      $.evolve({ selected }).emit(LibraryEvents.SelectionChanged({ ids: selected }))
    // Actions apply to the selection, or to the focused item when nothing is selected.
    const targets = $.model.selected.length > 0 ? $.model.selected : $.model.focused === null ? [] : [$.model.focused]
    const trashView = $.props.route._tag === "Trash"
    /** Hands the card to the item page, so opening it shows the card at once, and the list it came from. */
    const preview = (id: string) => ItemPreview.set(Option.fromNullishOr(items.find((item) => item.id === id)))
    const list = () => {
      const folders = AsyncResult.isSuccess($.queries.folders) ? $.queries.folders.value : []
      return OpenedFrom.set(Option.some({
        href: AppRoute.print($.props.route),
        label: titleOf($.props.route, folders),
        items: items.map((item) => ({ id: item.id, title: itemTitle(item) }))
      }))
    }
    /** Runs a bulk action on `ids`, clearing the selection when that's what it acted on. */
    const bulk = (action: typeof BulkAction.Type, ids: ReadonlyArray<string>, onSelection: boolean) => {
      const start = onSelection
        ? $.evolve({ menuOpen: false, selected: [] }).emit(LibraryEvents.SelectionChanged({ ids: [] }))
        : $.evolve({ menuOpen: false })
      switch (action) {
        case "pin":
        case "unpin":
          return start.run(UpdateItems.make({ ids, patch: { pinned: action === "pin" } }).pipe(Command.asNoop))
        case "readLater":
        case "markRead":
          return start.run(UpdateItems.make({ ids, patch: { readLater: action === "readLater" } }).pipe(Command.asNoop))
        case "archive":
        case "unarchive":
          return start.run(UpdateItems.make({ ids, patch: { archived: action === "archive" } }).pipe(Command.asNoop))
        case "trash":
          return start.run(TrashItems.make({ ids }).pipe(Command.asNoop))
        case "restore":
          return start.run(RestoreItems.make({ ids }).pipe(Command.asNoop))
        case "deleteForever":
          return start.run(DeleteForever.make({ ids }).pipe(Command.asNoop))
        case "refetch":
          // The server skips notes and files, and its toast counts only the links.
          return start.run(RefetchItems.make({ ids }).pipe(Command.asNoop))
        case "move":
        case "tag":
          // The palette acts on the selection it's given; the selection itself stays.
          return $.evolve({ menuOpen: false }).emit(LibraryEvents.SelectionChanged({ ids }), LibraryEvents.RequestedPalette({ mode: action }))
      }
    }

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
      PickedSort: ({ value }) => {
        const sort = ItemSort.literals.find((s) => s === value) ?? null
        return $.run(UpdateSettings.make({ patch: { sort: { scope: scopeOf($.props.route).viewKey, sort } } }))
      },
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
      FocusedItem: ({ id }) =>
        $.model.focused === id ? $.model : $.evolve({ focused: id, anchor: $.model.anchor ?? id }).run(preview(id)).run(list()),
      PressedItem: ({ id }) => $.run(preview(id)).run(list()),
      PressedMove: ({ by }) => {
        if (ids.length === 0) return $.model
        const current = $.model.focused === null ? -1 : ids.indexOf($.model.focused)
        const next = ids[Math.min(Math.max(current + by, 0), ids.length - 1)]!
        return $.evolve({ focused: next, anchor: next, scrollRequest: (n) => n + 1 }).run(FocusItem.make({ id: next }))
      },
      PressedOpen: () =>
        $.model.focused === null ? $.model : $.run(list()).run(AppNavigation.Item.push({ params: { id: $.model.focused } }).pipe(Command.asNoop)),
      PressedEdit: () =>
        $.model.focused === null
          ? $.model
          : $.run(list()).run(AppNavigation.Item.push({ params: { id: $.model.focused }, search: { edit: "note" } }).pipe(Command.asNoop)),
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
      // ⌘A takes what's loaded at once; the bar then offers the rest.
      PressedSelectAll: () => ids.length === 0 ? $.model : select(ids),
      ClickedSelectAll: () => {
        const { folder, state } = scopeOf($.props.route)
        const settings = AsyncResult.isSuccess($.queries.settings) ? $.queries.settings.value : undefined
        return $.run(
          ListItemIds.make({ q: searchOf($.props.route), folder, state, sort: sortOf($.props.route, settings) }).pipe(
            Command.map((all) => LibraryMessage.ReceivedAllIds({ ids: all }))
          )
        )
      },
      ReceivedAllIds: ({ ids }) => ids.length === 0 ? $.model : select(ids),
      // Items dropped on a folder have moved, so the selection that carried them is done.
      DroppedItems: () => $.model.selected.length === 0 ? $.model : select([]),
      PressedEscape: () => $.model.selected.length === 0 ? $.model : select([]),
      PressedSearch: () => $.run(FocusSearch.make()),
      ClickedBulk: ({ action }) => targets.length === 0 ? $.model : bulk(action, targets, true),
      // Each item is its own trigger, named by its id.
      OpenedItemMenu: ({ triggerId }) => {
        const id = triggerId?.startsWith(menuTriggerPrefix) ? triggerId.slice(menuTriggerPrefix.length) : null
        if (id === null) return $.model
        // Like a file manager: a selected item's menu acts on the whole selection.
        const menuFor = $.model.selected.includes(id) ? $.model.selected : [id]
        return $.evolve({ menuOpen: true, menuFor, focused: id, anchor: $.model.anchor ?? id })
      },
      ClosedItemMenu: () => $.evolve({ menuOpen: false }),
      PickedItemAction: ({ value }) => {
        const menuFor = $.model.menuFor
        const closed = $.evolve({ menuOpen: false })
        const [first] = menuFor
        if (first === undefined) return closed
        if (value === "open") return closed.run(list()).run(AppNavigation.Item.push({ params: { id: first } }).pipe(Command.asNoop))
        if (value === "copy") {
          const url = items.find((item) => item.id === first)?.url
          return url == null ? closed : closed.run(CopyText.make({ text: url, done: t.linkCopied }).pipe(Command.asNoop))
        }
        const action = BulkAction.literals.find((a) => a === value)
        return action === undefined ? closed : bulk(action, menuFor, menuFor === $.model.selected)
      },
      ClickedClearSelection: () => select([]),
      ClickedEmptyTrash: () => $.run(EmptyTrash.make().pipe(Command.asNoop)),
      OpenedShare: () => $.evolve({ shareOpen: true }),
      ClosedShare: () => $.evolve({ shareOpen: false }),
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
        id === null ? $.model : $.run(AppNavigation.Folder.push({ params: { id }, search: {} }).pipe(Command.asNoop))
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
      { key: "a", mod: true, message: LibraryMessage.PressedSelectAll() },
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
    const sort = sortOf(route, settings)
    const q = queryOf(route)
    const smart = smartFolderOf(route, folders)
    const title = titleOf(route, folders)
    const sharing = shareTargetOf(route, folders)
    return h.div.class("screen").children(appBar(h, {
      title,
      titleId: "library-title",
      search: searchBar(h, q, title, route._tag === "Library"),
      actions: [
        route._tag === "Trash" &&
          Button(h, { element: h.button.class("button", "danger", "small"), onPress: LibraryMessage.ClickedEmptyTrash() }).children(t.emptyTrashButton),
        sharing !== undefined && IconButton(h, {
          key: "share",
          props: { label: strings.shareLinks.share, icon: "share" },
          onEmit: { Pressed: () => LibraryMessage.OpenedShare() }
        }),
        sortMenu(h, sort, parseSearch(searchOf(route)).words.length > 0),
        viewToggle(h, mode)
      ]
    }), sharing !== undefined && ShareDialog(h, {
      key: `share-${sharing.kind}-${sharing.target}`,
      props: { ...sharing, open: model.shareOpen },
      onEmit: { Closed: () => LibraryMessage.ClosedShare() }
    }), h.section.class("library").attr("aria-labelledby", "library-title").children(
      smart !== undefined && h.p.class("smart-query").children(icon(h, "folderSearch"), t.smartQuery(smart)),
      filterChips(h, q),
      AsyncResult.match(h.queries.items, {
        onInitial: () => h.p.class("muted", "pad").attr("aria-busy", "true").children(strings.loading),
        onFailure: () => h.p.class("notice", "error").attr("role", "alert").children(strings.errors.generic),
        onSuccess: ({ value, waiting }) => {
          // Results for older words: show the ones that fit what's typed now, unless none do.
          const stale = waiting && value.pages[0] !== undefined && value.pages[0].q !== searchOf(route)
          const narrowed = stale ? value.items.filter(matchesLocally(searchOf(route))) : value.items
          const items = narrowed.length === 0 && stale ? value.items : narrowed
          return items.length === 0
            ? emptyView(h, route, q, smart !== undefined)
            : itemMenu(h, route, items, model, (area) => results(h, items, value.more._tag === "Available", model, mode, waiting, `${route._tag}:${q}:${sort}`, area))
        }
      }),
      // After the list, so it sticks to the bottom of the screen while you scroll.
      model.selected.length > 0 && bulkBar(
        h,
        route,
        model.selected.length,
        AsyncResult.isSuccess(h.queries.items) ? h.queries.items.value.pages[0]?.total ?? 0 : 0,
        hasLinks(AsyncResult.isSuccess(h.queries.items) ? h.queries.items.value.items : [], model.selected)
      )
    ))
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
      RefetchItems.layer,
      DeleteForever.layer,
      EmptyTrash.layer,
      UpdateSettings.layer,
      FocusItem.layer,
      FocusSearch.layer,
      ListItemIds.layer,
      CopyText.layer
    ).pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))
  )
)

type H = Html.H<LibraryMessage>

/** The search a smart folder shows, when the route is one. */
const smartFolderOf = (route: LibraryRoute, folders: ReadonlyArray<Folder>) =>
  route._tag === "Folder" ? folders.find((f) => f.id === route.params.id)?.query ?? undefined : undefined

/** What the share button shares: the folder shown, or the one tag searched for. */
const shareTargetOf = (route: LibraryRoute, folders: ReadonlyArray<Folder>) => {
  if (route._tag === "Folder") {
    const folder = folders.find((f) => f.id === route.params.id)
    return folder === undefined ? undefined : { kind: "folder" as const, target: folder.id, label: folder.name }
  }
  if (route._tag !== "Library") return undefined
  const tag = /^tag:(?:"([^"]+)"|(\S+))$/.exec(queryOf(route).trim())
  const name = tag?.[1] ?? tag?.[2]
  return name === undefined ? undefined : { kind: "tag" as const, target: name.toLowerCase(), label: `#${name.toLowerCase()}` }
}

const titleOf = (route: LibraryRoute, folders: ReadonlyArray<{ id: string; name: string }>) =>
  route._tag === "Folder"
    ? folders.find((f) => f.id === route.params.id)?.name ?? t.folders
    : route._tag === "Pinned"
    ? t.pinned
    : route._tag === "Later"
    ? t.later
    : route._tag === "Archive"
    ? t.archive
    : route._tag === "Trash"
    ? t.trash
    : t.everything

const itemTypes = ["link", "note", "image", "pdf"] as const

/** Whether some of `ids` may be links that can be fetched again. Items not loaded yet, from Select all, might be. */
const hasLinks = (items: ReadonlyArray<Item>, ids: ReadonlyArray<string>) => {
  const byId = new Map(items.map((item) => [item.id, item]))
  return ids.some((id) => {
    const item = byId.get(id)
    return item === undefined || (item.type === "link" && item.url !== null)
  })
}

/**
 * The header's search: the type to show, the search text, and saving the
 * search as a smart folder once there is one.
 */
const searchBar = (h: H, q: string, place: string, canSave: boolean) => {
  const types = parseSearch(q).types
  return h.div.class("header-search").children(
    SelectMenu(h, {
      key: "type",
      props: {
        label: t.filterByType,
        hideLabel: true,
        quiet: true,
        value: types.length === 1 ? types[0]! : "all",
        items: [{ value: "all", label: t.allTypes }, ...itemTypes.map((type) => ({ value: type, label: t.typesPlural[type] }))]
      },
      onEmit: { Picked: ({ value }) => LibraryMessage.ClickedTypeFilter({ type: itemTypes.find((type) => type === value) ?? null }) }
    }),
    h.span.class("header-search-sep").attr("aria-hidden", "true"),
    icon(h, "search"),
    h.label.class("visually-hidden").attr("for", "library-search").children(t.searchLabel),
    Input(h, {
      element: h.input.class("header-search-input").id("library-search"),
      props: { value: q },
      onUpdate: ({ value }) => LibraryMessage.UpdatedSearch({ text: value })
    }).attrs({ type: "search", placeholder: t.searchIn(place), autocomplete: "off", spellcheck: "false", "aria-keyshortcuts": "/" }),
    canSave && q.trim() !== "" && IconButton(h, {
      key: "save-search",
      props: { label: t.saveSmartFolder, icon: "folderPlus", small: true },
      onEmit: { Pressed: () => LibraryMessage.ClickedSaveSmartFolder() }
    }),
    h.kbd.class("keycap", "search-key").attr("aria-hidden", "true").children("/")
  )
}

/**
 * The view's order. The default lists newest first, or the best matches
 * first while searching with words, so it's named for what it does now.
 */
const sortMenu = (h: H, sort: ItemSort | null, searching: boolean) => {
  const items = [
    { value: "default", label: searching ? t.sorts.bestMatch : t.sorts.newest },
    ...ItemSort.literals.filter((value) => searching || value !== "newest").map((value) => ({ value, label: t.sorts[value] }))
  ]
  return SelectMenu(h, {
    key: "sort",
    props: { label: t.sort, hideLabel: true, quiet: true, value: sort === null || (!searching && sort === "newest") ? "default" : sort, items },
    onEmit: { Picked: ({ value }) => LibraryMessage.PickedSort({ value }) }
  })
}

// Pressing the view that is already on keeps it.
const viewToggle = (h: H, mode: "grid" | "list") =>
  IconToggle(h, {
    key: "view",
    props: {
      label: t.view,
      value: mode,
      options: [{ value: "grid", label: t.grid, icon: "grid" }, { value: "list", label: t.list, icon: "list" }]
    },
    onEmit: { Picked: ({ value }) => LibraryMessage.ClickedView({ mode: value === "list" ? "list" : "grid" }) }
  })

const filterChips = (h: H, q: string) => {
  const filters = parseSearch(q)
  const chips: Array<[string, string]> = [
    ...filters.tags.map((v): [string, string] => ["tag", v]),
    ...filters.folders.map((v): [string, string] => ["folder", v]),
    ...filters.sites.map((v): [string, string] => ["site", v]),
    ...filters.not.tags.map((v): [string, string] => ["-tag", v]),
    ...filters.not.folders.map((v): [string, string] => ["-folder", v]),
    ...filters.not.sites.map((v): [string, string] => ["-site", v]),
    ...filters.not.types.map((v): [string, string] => ["-type", v])
  ]
  const before = /(?:^|\s)before:(\S+)/i.exec(q)?.[1]
  const after = /(?:^|\s)after:(\S+)/i.exec(q)?.[1]
  if (before !== undefined) chips.push(["before", before])
  if (after !== undefined) chips.push(["after", after])
  if (filters.state !== undefined) chips.push(["is", filters.state])
  for (const flag of ["untagged", "unfiled", "pinned", "later", "highlighted", "reminder", "broken"] as const) {
    if (filters.not[flag]) chips.push(["-is", flag])
    else if (filters[flag] && (flag === "untagged" || flag === "unfiled" || flag === "highlighted" || flag === "reminder" || flag === "broken")) chips.push(["is", flag])
  }
  if (chips.length === 0) return null
  return h.ul.class("filter-chips").attr("aria-label", "Filters").children(
    chips.map(([key, value]) =>
      h.li.key(`${key}:${value}`).class("filter-chip").children(
        h.span.class("filter-key").children(`${key}:`),
        h.span(` ${value}`),
        Button(h, { element: h.button.class("tag-remove").attr("aria-label", `Remove ${key} ${value}`), onPress: LibraryMessage.ClickedRemoveFilter({ key, value }) })
          .children(icon(h, "x"))
      )
    )
  )
}

const bulkIcon: Record<typeof BulkAction.Type, IconName> = {
  move: "folder",
  tag: "tag",
  pin: "pin",
  unpin: "pinOff",
  readLater: "later",
  markRead: "bookCheck",
  archive: "archive",
  unarchive: "archiveRestore",
  trash: "trash",
  restore: "restore",
  deleteForever: "trash",
  refetch: "refresh"
}

/** What you can do with the selected items, floating at the bottom of the screen. */
const bulkBar = (h: H, route: LibraryRoute, count: number, total: number, links: boolean) => {
  type Action = readonly [typeof BulkAction.Type, string, boolean]
  const actions: ReadonlyArray<Action> = route._tag === "Trash"
    ? [["restore", t.restore, false], ["deleteForever", t.deleteForever, true]]
    : [
      ["move", t.move, false],
      ["tag", t.tag, false],
      route._tag === "Pinned" ? ["unpin", t.unpin, false] : ["pin", t.pin, false],
      ...(route._tag === "Later"
        ? [["markRead", t.markRead, false] as const]
        : route._tag === "Archive"
        ? []
        : [["readLater", t.readLater, false] as const]) satisfies ReadonlyArray<Action>,
      route._tag === "Archive" ? ["unarchive", t.unarchive, false] : ["archive", t.archiveAction, false],
      ...(links ? [["refetch", t.refetch, false] as const] : []) satisfies ReadonlyArray<Action>,
      ["trash", t.trashAction, true]
    ]
  // Arrow keys move along the actions; Tab leaves the bar.
  return Toolbar(h, {
    props: { items: [...(count < total ? [{ value: "all" }] : []), ...actions.map(([value]) => ({ value })), { value: "clear" }] },
    view: (toolbar) =>
      toolbar.root(h.div.class("bulk-bar").attr("aria-label", t.selected(count))).children(
        h.span.class("bulk-count").attr("aria-live", "polite").children(t.selected(count)),
        count < total && Button(h, {
          element: toolbar.button({ element: h.button.class("bulk-button"), value: "all" }),
          onPress: LibraryMessage.ClickedSelectAll()
        }).children(t.selectAll(total)),
        toolbar.separator(h.div.class("bulk-sep")),
        actions.map(([action, label, danger]) =>
          Button(h, {
            element: toolbar.button({ element: h.button.class("bulk-button", danger && "danger"), value: action }),
            onPress: LibraryMessage.ClickedBulk({ action })
          }).children(icon(h, bulkIcon[action]), label)
        ),
        toolbar.separator(h.div.class("bulk-sep")),
        Button(h, {
          element: toolbar.button({
            element: h.button.class("bulk-button", "bulk-clear").attrs({ "aria-label": t.clearSelection, "aria-keyshortcuts": "Escape" }),
            value: "clear"
          }),
          onPress: LibraryMessage.ClickedClearSelection()
        }).children(icon(h, "x"), h.kbd.class("bulk-key").attr("aria-hidden", "true").children("Esc"))
      )
  })
}

const emptyView = (h: H, route: LibraryRoute, q: string, smart: boolean) => {
  if (q !== "") return emptyState(h, { icon: "search", title: t.noResults, hint: t.noResultsHint })
  if (smart) return emptyState(h, { icon: "folderSearch", title: t.emptySmartFolder })
  switch (route._tag) {
    case "Folder":
      return emptyState(h, { icon: "folder", title: t.emptyFolder })
    case "Pinned":
      return emptyState(h, { icon: "pin", title: t.emptyPinned, hint: t.emptyPinnedHint })
    case "Later":
      return emptyState(h, { icon: "later", title: t.emptyLater, hint: t.emptyLaterHint })
    case "Archive":
      return emptyState(h, { icon: "archive", title: t.emptyArchive })
    case "Trash":
      return emptyState(h, { icon: "trash", title: t.emptyTrash })
    case "Library":
      return emptyState(h, { icon: "inbox", title: t.empty.title, hint: t.empty.hint, action: firstSteps(h) })
  }
}

/** Ways in for a new library, which go away with the empty state once anything is saved. */
const firstSteps = (h: H) =>
  h.nav.class("first-steps").attr("aria-label", t.empty.start).children(
    h.span.class("first-steps-title").children(t.empty.start),
    h.a.attr("href", AppRoute.SettingsPage.href({ params: { section: "data" } })).children(icon(h, "upload"), t.empty.importBookmarks),
    h.a.attr("href", "https://aruvi.praveenjuge.com/extension").attr("target", "_blank").attr("rel", "noopener")
      .children(icon(h, "download"), t.empty.extension),
    h.a.attr("href", AppRoute.SettingsPage.href({ params: { section: "connections" } })).children(icon(h, "bot"), t.empty.agent)
  )

const results = (
  h: H,
  items: ReadonlyArray<Item>,
  hasMore: boolean,
  model: MenuModel & { readonly selected: ReadonlyArray<string>; readonly focused: string | null; readonly scrollRequest: number },
  mode: "grid" | "list",
  waiting: boolean,
  dataset: string,
  menuArea: MenuArea
) => {
  const selected = new Set(model.selected)
  const inMenu = new Set(model.menuOpen ? model.menuFor : [])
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
            element: h.li.key(item.id).class("item", isSelected ? "selected" : "", inMenu.has(item.id) && "menu-open").attrs({
              "data-item-id": item.id,
              tabindex: item.id === model.focused || (model.focused === null && index === 0) ? "0" : "-1",
              "data-focused": `${item.id === model.focused}`
            })
              // A selected item carries the whole selection to a folder.
              .draggable({ [DragType.items]: encodeDraggedItems(isSelected ? model.selected : [item.id]) }, { effectAllowed: "move" })
              .on("dragend", ({ dropped }) => dropped && isSelected ? LibraryMessage.DroppedItems() : undefined)
              .on("focus", LibraryMessage.FocusedItem({ id: item.id }))
              .on("pointerdown", LibraryMessage.PressedItem({ id: item.id }))
              .on("click", ({ shift, meta, ctrl }) =>
                shift || meta || ctrl ? LibraryMessage.ClickedItem({ id: item.id, shift, toggle: meta || ctrl }) : undefined, { preventDefault: true }),
            index
          }).children(menuArea(item.id, [
            Toggle(h, {
              element: h.button.class("select-box").attrs({ "aria-label": `${t.selectItem} ${item.title || item.url || t.untitled}`, tabindex: "-1" }),
              props: { pressed: isSelected },
              onToggle: () => LibraryMessage.ToggledItem({ id: item.id })
            }).children(icon(h, isSelected ? "squareCheck" : "square")),
            mode === "grid" ? itemCard(h, item) : itemRow(h, item)
          ]))
        })
      )
  })
}

/** Wraps an item's content in the area a right click on it opens the menu from. */
type MenuArea = (id: string, children: ReadonlyArray<View.Content<LibraryMessage>>) => View.Content<LibraryMessage>
const menuTriggerPrefix = "item-menu-"

type MenuModel = { readonly menuOpen: boolean; readonly menuFor: ReadonlyArray<string> }
type MenuAction = { readonly value: string; readonly label: string; readonly icon: IconName; readonly danger?: boolean; readonly href?: string }

/** What the right-click menu offers, in groups split by a line. One item gets open and its link too. */
const menuGroups = (route: LibraryRoute, items: ReadonlyArray<Item>, ids: ReadonlyArray<string>): ReadonlyArray<ReadonlyArray<MenuAction>> => {
  const one = ids.length === 1 ? items.find((item) => item.id === ids[0]) : undefined
  const open: Array<MenuAction> = one === undefined ? [] : [
    { value: "open", label: t.open, icon: "arrowRight" },
    ...(one.url === null ? [] : [
      { value: "original", label: t.openOriginal, icon: "externalLink", href: one.url },
      { value: "copy", label: t.copyLink, icon: "copy" }
    ] satisfies Array<MenuAction>)
  ]
  if (route._tag === "Trash") {
    return [open, [{ value: "restore", label: t.restore, icon: "restore" }, { value: "deleteForever", label: t.deleteForever, icon: "trash", danger: true }]]
  }
  const later = one !== undefined ? one.readLaterAt !== null : route._tag === "Later"
  const pinned = one !== undefined ? one.pinnedAt !== null : route._tag === "Pinned"
  const archived = one !== undefined ? one.state === "archived" : route._tag === "Archive"
  return [
    open,
    [
      pinned ? { value: "unpin", label: t.unpin, icon: "pinOff" } : { value: "pin", label: t.pin, icon: "pin" },
      later ? { value: "markRead", label: t.markRead, icon: "bookCheck" } : { value: "readLater", label: t.readLater, icon: "later" },
      { value: "move", label: t.moveToFolder, icon: "folder" },
      { value: "tag", label: t.addTags, icon: "tag" },
      archived ? { value: "unarchive", label: t.unarchive, icon: "archiveRestore" } : { value: "archive", label: t.archiveAction, icon: "archive" },
      ...(hasLinks(items, ids) ? [{ value: "refetch", label: t.refetch, icon: "refresh" }] satisfies Array<MenuAction> : [])
    ],
    [{ value: "trash", label: t.trashAction, icon: "trash", danger: true }]
  ]
}

/** A right click on an item opens what you can do with it, or with the selection it's in. */
const itemMenu = (h: H, route: LibraryRoute, items: ReadonlyArray<Item>, model: MenuModel, content: (area: MenuArea) => View.Content<LibraryMessage>) => {
  const groups = menuGroups(route, items, model.menuFor).filter((group) => group.length > 0)
  return ContextMenu(h, {
    key: "item-menu",
    props: { open: model.menuOpen, items: groups.flat().map(({ value, label }) => ({ value, label })) },
    onEmit: {
      RequestedOpen: ({ triggerId }) => LibraryMessage.OpenedItemMenu({ triggerId }),
      RequestedClose: () => LibraryMessage.ClosedItemMenu(),
      Picked: ({ value }) => LibraryMessage.PickedItemAction({ value }),
      Highlighted: () => undefined,
      Settled: () => undefined
    },
    view: (menu) =>
      h.div.class("item-menu").children(
        content((id, children) => menu.trigger(h.div.class("item-area").id(`${menuTriggerPrefix}${id}`).attr("tabindex", "-1")).children(...children)),
        menu.positioner(h.div.class("menu-positioner")).children(
          menu.popup(h.div.class("menu")).children(
            groups.flatMap((group, index) => [
              index > 0 ? menu.separator(h.div.class("menu-sep")) : null,
              ...group.map(({ value, label, icon: name, danger, href }) =>
                href === undefined
                  ? menu.item({ element: h.div.class("menu-item", danger === true && "danger"), value }).children(icon(h, name), label)
                  : menu.linkItem({ element: h.a.class("menu-item").attrs({ href, target: "_blank", rel: "noopener noreferrer" }), value })
                    .children(icon(h, name), label)
              )
            ])
          )
        )
      )
  })
}
