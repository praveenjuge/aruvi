import type { Folder } from "@aruvi/api/domain/Item"
import { Layer, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Router, UiSchema, type View } from "effect/ui"
import { Html } from "effect/ui/html"
import { Menu, NavigationLinks, Tooltip } from "effect/ui/kit"
import { icon, type IconName } from "../components/Icons.ts"
import { editingFor, folderActions, folderDialog, FolderEditing, newFolder, notEditing, saveFolder } from "../components/FolderEditor.ts"
import { decodeDraggedItems, DragType, folderIcon, folderTone } from "../components/Folders.ts"
import { AppRoute } from "../routes.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import { CreateFolder, DeleteFolder, UpdateFolder, UpdateItems } from "../services/Commands.ts"
import { loading } from "../components/Loading.ts"
import { usesOf } from "../components/Tags.ts"
import { ListFolders, ListTags } from "../services/Library.ts"
import { IconButton, tooltipContent, tooltipProps } from "../components/Tooltip.ts"
import { strings } from "../strings.ts"

const t = strings.library
const s = strings.sidebar
const AppNavigation = Router.navigable(AppRoute)

const SidebarEvents = UiSchema.TaggedEnum({ Navigated: {} })

/** The sidebar holds what's used most. The Folders and Tags pages have the rest. */
const SHOWN = 5

const mostUsed = <T extends { readonly name: string }>(all: ReadonlyArray<T>, count: (one: T) => number) =>
  [...all].sort((a, b) => count(b) - count(a) || a.name.localeCompare(b.name)).slice(0, SHOWN)

const SidebarMessage = UiSchema.TaggedEnum({
  ClickedNewFolder: { parentId: Schema.NullOr(Schema.String) },
  UpdatedFolderName: { name: Schema.String },
  SubmittedFolder: {},
  CancelledFolder: {},
  OpenedFolderMenu: { id: Schema.String },
  ClosedFolderMenu: {},
  PickedFolderAction: {
    id: Schema.String,
    name: Schema.String,
    query: Schema.NullOr(Schema.String),
    current: Schema.Boolean,
    action: Schema.String
  },
  ClickedLink: {},
  RequestedTip: { id: Schema.NullOr(Schema.String) },
  CreatedFolder: { id: Schema.NullOr(Schema.String) },
  DraggedOver: { target: Schema.NullOr(Schema.String) },
  DraggedOut: { target: Schema.NullOr(Schema.String) },
  Dropped: { target: Schema.NullOr(Schema.String), data: Schema.Record(Schema.String, Schema.String) }
})
type SidebarMessage = typeof SidebarMessage.Type

/**
 * `tip` is the folder whose ⋯ button shows its tooltip. `dropOn` is the
 * folder a drag is over, `"top"` for the Folders heading.
 */
const SidebarModel = Schema.Struct({
  editing: FolderEditing,
  menuFor: Schema.NullOr(Schema.String),
  tip: Schema.NullOr(Schema.String),
  dropOn: Schema.NullOr(Schema.String)
})

const top = "top"

export const Sidebar = Html.component({
  name: "Sidebar",
  props: Schema.Struct({ route: AppRoute }),
  model: SidebarModel,
  message: SidebarMessage,
  events: SidebarEvents,
  queries: {
    folders: { query: ListFolders, args: () => ({}) },
    tags: { query: ListTags, args: () => ({}) }
  }
}).make({
  init: () => ({ editing: notEditing, menuFor: null, tip: null, dropOn: null }),
  update: ($, message) =>
    SidebarMessage.match(message, {
      ClickedNewFolder: ({ parentId }) => $.evolve({ editing: newFolder(parentId), menuFor: null }),
      UpdatedFolderName: ({ name }) => $.evolve({ editing: (editing) => ({ ...editing, text: name }) }),
      SubmittedFolder: () => {
        const { editing } = $.model
        return editing.text.trim() === ""
          ? $.model
          : $.evolve({ editing: { ...editing, open: false } }).run(saveFolder(editing, (id) => SidebarMessage.CreatedFolder({ id })))
      },
      CreatedFolder: ({ id }) =>
        id === null ? $.model : $.run(AppNavigation.Folder.push({ params: { id }, search: {} }).pipe(Command.asNoop)),
      CancelledFolder: () => $.evolve({ editing: (editing) => ({ ...editing, open: false }) }),
      OpenedFolderMenu: ({ id }) => $.evolve({ menuFor: id }),
      ClosedFolderMenu: () => $.evolve({ menuFor: null }),
      PickedFolderAction: ({ id, name, query, current, action }) => {
        const editing = editingFor(action, { id, name, query })
        if (editing !== undefined) return $.evolve({ editing, menuFor: null })
        const step = $.evolve({ menuFor: null }).run(DeleteFolder.make({ id }).pipe(Command.asNoop))
        return current ? step.run(AppNavigation.Library.push({ search: {} }).pipe(Command.asNoop)) : step
      },
      ClickedLink: () => $.emit(SidebarEvents.Navigated()),
      // A close for another folder's tooltip leaves the one that's open.
      RequestedTip: ({ id }) => id === null || $.model.tip !== id ? $.evolve({ tip: id }) : $.model,
      DraggedOver: ({ target }) => $.evolve({ dropOn: target ?? top }),
      // A leave from a folder the drag already left for another changes nothing.
      DraggedOut: ({ target }) => $.model.dropOn === (target ?? top) ? $.evolve({ dropOn: null }) : $.model,
      Dropped: ({ target, data }) => {
        const done = $.evolve({ dropOn: null })
        const folders = AsyncResult.isSuccess($.queries.folders) ? $.queries.folders.value : []
        const folderId = data[DragType.folder]
        if (folderId !== undefined) {
          const folder = folders.find((f) => f.id === folderId)
          return folder === undefined || folder.id === target || folder.parentId === target
            ? done
            : done.run(UpdateFolder.make({ id: folder.id, parentId: target }).pipe(Command.asNoop))
        }
        const ids = Option.getOrElse(decodeDraggedItems(data[DragType.items]), () => [])
        return ids.length === 0 || target === null
          ? done
          : done.run(UpdateItems.make({ ids, patch: { folderId: target } }).pipe(Command.asNoop))
      }
    }),
  view: (h, model) => {
    const route = h.props.route
    const folders = AsyncResult.isSuccess(h.queries.folders) ? h.queries.folders.value : []
    const tags = AsyncResult.isSuccess(h.queries.tags) ? h.queries.tags.value : []
    const q = "search" in route && "q" in route.search ? route.search.q ?? "" : ""
    return NavigationLinks(h, {
      props: { orientation: "vertical" },
      view: (nav) => {
        const anchor: Anchor = (href, iconName, label, current, { folder, count = 0 } = {}) => {
          const link = h.a.class("nav-link", folder !== undefined && folderTone(folder.id)).attr("href", href)
          const countId = `count-${folder?.id ?? label}`
          return nav.link({
            element: (folder === undefined ? link : link.draggable({ [DragType.folder]: folder.id }, { effectAllowed: "move" }))
              .attrs(count > 0 ? { "aria-describedby": countId } : {}),
            active: current
          })
            .on("click", SidebarMessage.ClickedLink()).children(
              icon(h, iconName),
              h.span.class("nav-label").children(label),
              count > 0 && h.span.class("nav-count").attr("aria-hidden", "true").children(count.toLocaleString()),
              count > 0 && h.span.id(countId).attr("hidden", "").children(t.itemCount(count))
            )
        }
        const heading = (id: string, href: string, label: string, current: boolean) =>
          h.h2.id(id).children(
            nav.link({ element: h.a.class("nav-heading-link").attr("href", href), active: current }).on("click", SidebarMessage.ClickedLink())
              .children(label, icon(h, "chevronRight"))
          )
        const link: Anchor = (href, iconName, label, current) => nav.item(h.li.key(href)).children(anchor(href, iconName, label, current))
        return nav.root(h.nav.class("sidebar-nav").attr("aria-label", s.label)).children(
          nav.list(h.ul.class("nav-list")).children(
            link(AppRoute.Library.href(), "inbox", t.everything, route._tag === "Library" && q === ""),
            link(AppRoute.Pinned.href(), "pin", t.pinned, route._tag === "Pinned"),
            link(AppRoute.Later.href(), "later", t.later, route._tag === "Later"),
            link(AppRoute.Shuffle.href(), "shuffle", t.shuffle, route._tag === "Shuffle"),
            link(AppRoute.Archive.href(), "archive", t.archive, route._tag === "Archive"),
            link(AppRoute.Trash.href(), "trash", t.trash, route._tag === "Trash"),
            link(AppRoute.Settings.href(), "settings", t.settings, false)
          ),
          h.div.class("nav-section").attrs({ role: "group", "aria-labelledby": "nav-folders" }).children(
            h.div.class("nav-heading", model.dropOn === top && "drop-here")
              .dropTarget({ accepts: [DragType.folder], dropEffect: "move" })
              .on("drop", ({ data }) => SidebarMessage.Dropped({ target: null, data }))
              .on("dragenter", SidebarMessage.DraggedOver({ target: null }))
              .on("dragleave", SidebarMessage.DraggedOut({ target: null }))
              .children(
              heading("nav-folders", AppRoute.Folders.href(), t.folders, route._tag === "Folders"),
              IconButton(h, {
                key: "new-folder",
                props: { label: t.newFolder, icon: "plus", small: true, side: "right" },
                onEmit: { Pressed: () => SidebarMessage.ClickedNewFolder({ parentId: null }) }
              })
            ),
            nav.list(h.ul.class("nav-list")).children(folderItems(h, folders, route, model, anchor))
          ),
          tags.length > 0 && h.div.class("nav-section").attrs({ role: "group", "aria-labelledby": "nav-tags" }).children(
            h.div.class("nav-heading").children(heading("nav-tags", AppRoute.Tags.href(), t.tags, route._tag === "Tags")),
            nav.list(h.ul.class("nav-list")).children(
              mostUsed(tags, usesOf).map((tag) =>
                nav.item(h.li.key(`tag:${tag.name}`)).children(
                  anchor(AppRoute.Library.href({ search: { q: `tag:${tag.name}` } }), tag.personCount > 0 ? "hash" : "sparkles", tag.name, q === `tag:${tag.name}`, { count: usesOf(tag) })
                )
              )
            )
          ),
          (AsyncResult.isInitial(h.queries.folders) || AsyncResult.isInitial(h.queries.tags)) && loading(h, "sidebar-loading"),
          folderDialog(h, model.editing, {
            text: (name) => SidebarMessage.UpdatedFolderName({ name }),
            submit: SidebarMessage.SubmittedFolder(),
            close: SidebarMessage.CancelledFolder()
          })
        )
      }
    })
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(ListFolders.layer, ListTags.layer, CreateFolder.layer, UpdateFolder.layer, UpdateItems.layer, DeleteFolder.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)

type H = Html.H<SidebarMessage>
type Model = typeof SidebarModel.Type

type Anchor = (href: string, iconName: IconName, label: string, current: boolean, extra?: { readonly folder?: Folder; readonly count?: number }) => View.Content<SidebarMessage>

const folderItems = (h: H, folders: ReadonlyArray<Folder>, route: AppRoute, model: Model, anchor: Anchor) => {
  const currentId = route._tag === "Folder" ? route.params.id : null
  return mostUsed(folders, (folder) => folder.itemCount).map((folder) => {
    const current = folder.id === currentId
    const row = anchor(AppRoute.Folder.href({ params: { id: folder.id } }), folderIcon(folder), folder.name, current, { folder, count: folder.itemCount })
    const li = h.li.key(folder.id).class(model.dropOn === folder.id && "drop-here")
    const target = folder.query !== null ? li : li
      .dropTarget({ accepts: [DragType.items, DragType.folder], dropEffect: "move" })
      .on("drop", ({ data }) => SidebarMessage.Dropped({ target: folder.id, data }))
      .on("dragenter", SidebarMessage.DraggedOver({ target: folder.id }))
      .on("dragleave", SidebarMessage.DraggedOut({ target: folder.id }))
    return target.children(
      folderMenu(h, folder, row, current, model.menuFor === folder.id, model.tip === folder.id)
    )
  })
}

const folderMenu = (h: H, folder: Folder, row: View.Content<SidebarMessage>, current: boolean, open: boolean, tip: boolean) => {
  const actions = folderActions(folder)
  return Menu(h, {
    key: folder.id,
    props: { open, items: actions.map(({ value, label }) => ({ value, label })), side: "bottom", align: "end" },
    onEmit: {
      RequestedOpen: () => SidebarMessage.OpenedFolderMenu({ id: folder.id }),
      RequestedClose: () => SidebarMessage.ClosedFolderMenu(),
      Picked: ({ value }) =>
        SidebarMessage.PickedFolderAction({ id: folder.id, name: folder.name, query: folder.query, current, action: value }),
      Highlighted: () => undefined,
      RequestedQuery: () => undefined,
      Settled: () => undefined
    },
    view: (menu) =>
      // The row's link keeps Tab; Shift+F10 on it still reaches the row.
      menu.contextTrigger(h.div.class("folder-row").attr("tabindex", "-1")).children(
        row,
        Tooltip(h, {
          key: `tip-${folder.id}`,
          props: { ...tooltipProps, open: tip && !open, side: "right" },
          onEmit: {
            RequestedOpen: () => SidebarMessage.RequestedTip({ id: folder.id }),
            RequestedClose: () => tip ? SidebarMessage.RequestedTip({ id: null }) : undefined
          },
          view: (tooltip) =>
            h.span.class("tooltip-root").children(
              menu.trigger({
                // An id of its own: the kit numbers the rest by how often they're drawn, and a tooltip draws again.
                element: tooltip.trigger(h.button.id(`folder-menu-${folder.id}`).class("icon-button", "small", "row-menu").attrs({ "aria-label": s.folderActions(folder.name) }))
              }).children(icon(h, "ellipsis")),
              tooltip.positioner(h.div.class("tooltip-positioner")).children(
                tooltip.popup(h.div.class("tooltip")).children(tooltipContent(h, s.more))
              )
            )
        }),
        menu.positioner(h.div.class("menu-positioner")).children(
          menu.popup(h.div.class("menu")).children(
            actions.map(({ value, label, icon: name, danger }) =>
              menu.item({ element: h.div.class("menu-item", danger === true && "danger"), value }).children(icon(h, name), label)
            )
          )
        )
      )
  })
}
