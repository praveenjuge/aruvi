import type { Folder } from "@aruvi/api/domain/Item"
import { Layer, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Router, UiSchema, type View } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Dialog, Field, Form, Input, Menu, NavigationLinks, Tooltip } from "effect/ui/kit"
import { icon, type IconName } from "../components/Icons.ts"
import { decodeDraggedItems, DragType, folderOptions } from "../components/Folders.ts"
import { AppRoute } from "../routes.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import { CreateFolder, DeleteFolder, UpdateFolder, UpdateItems } from "../services/Commands.ts"
import { ListFolders, ListTags } from "../services/Library.ts"
import { IconButton, tooltipContent, tooltipProps } from "../components/Tooltip.ts"
import { strings } from "../strings.ts"

const t = strings.library
const s = strings.sidebar
const AppNavigation = Router.navigable(AppRoute)

const SidebarEvents = UiSchema.TaggedEnum({ Navigated: {} })

const Editing = Schema.Union([
  Schema.TaggedStruct("None", {}),
  Schema.TaggedStruct("New", { parentId: Schema.NullOr(Schema.String), name: Schema.String }),
  Schema.TaggedStruct("Rename", { id: Schema.String, name: Schema.String }),
  /** A smart folder's search. `name` holds the search text, so one form serves all three. */
  Schema.TaggedStruct("Search", { id: Schema.String, name: Schema.String })
])
type Editing = typeof Editing.Type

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
  /** A drag over a folder, or over the Folders heading when `target` is `null`. */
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
  editing: Editing,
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
  init: () => ({ editing: { _tag: "None" as const }, menuFor: null, tip: null, dropOn: null }),
  update: ($, message) =>
    SidebarMessage.match(message, {
      ClickedNewFolder: ({ parentId }) => $.evolve({ editing: { _tag: "New", parentId, name: "" }, menuFor: null }),
      UpdatedFolderName: ({ name }) =>
        $.evolve({ editing: (editing) => editing._tag === "None" ? editing : { ...editing, name } }),
      SubmittedFolder: () => {
        const editing = $.model.editing
        if (editing._tag === "None") return $.model
        const name = editing.name.trim()
        const done = $.evolve({ editing: { _tag: "None" } })
        if (name === "") return done
        switch (editing._tag) {
          case "New":
            return done.run(
              CreateFolder.make({ name, parentId: editing.parentId }).pipe(Command.map((id) => SidebarMessage.CreatedFolder({ id })))
            )
          case "Rename":
            return done.run(UpdateFolder.make({ id: editing.id, name }).pipe(Command.asNoop))
          case "Search":
            return done.run(UpdateFolder.make({ id: editing.id, query: name }).pipe(Command.asNoop))
        }
      },
      CreatedFolder: ({ id }) =>
        id === null ? $.model : $.run(AppNavigation.Folder.push({ params: { id }, search: {} }).pipe(Command.asNoop)),
      CancelledFolder: () => $.evolve({ editing: { _tag: "None" } }),
      OpenedFolderMenu: ({ id }) => $.evolve({ menuFor: id }),
      ClosedFolderMenu: () => $.evolve({ menuFor: null }),
      PickedFolderAction: ({ id, name, query, current, action }) => {
        if (action === "rename") return $.evolve({ editing: { _tag: "Rename", id, name }, menuFor: null })
        if (action === "search") return $.evolve({ editing: { _tag: "Search", id, name: query ?? "" }, menuFor: null })
        if (action === "subfolder") return $.evolve({ editing: { _tag: "New", parentId: id, name: "" }, menuFor: null })
        const step = $.evolve({ menuFor: null }).run(DeleteFolder.make({ id }).pipe(Command.asNoop))
        return current ? step.run(AppNavigation.Library.push({ search: {} }).pipe(Command.asNoop)) : step
      },
      ClickedLink: () => $.emit(SidebarEvents.Navigated()),
      // A close for another folder's tooltip leaves the one that's open.
      RequestedTip: ({ id }) => id === null || $.model.tip !== id ? $.evolve({ tip: id }) : $.model,
      DraggedOver: ({ target }) => $.evolve({ dropOn: target ?? top }),
      // A leave from a folder the drag already left for another changes nothing.
      DraggedOut: ({ target }) => $.model.dropOn === (target ?? top) ? $.evolve({ dropOn: null }) : $.model,
      // Items move into the folder; a folder moves under it. Both are changes with Undo.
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
        // A folder's count describes its link, so the link's name stays the folder's name.
        const anchor: Anchor = (href, iconName, label, current, folder) => {
          const counted = folder !== undefined && folder.itemCount > 0
          const link = h.a.class("nav-link").attr("href", href)
          return nav.link({
            element: folder === undefined
              ? link
              : link.draggable({ [DragType.folder]: folder.id }, { effectAllowed: "move" })
                .attrs(counted ? { "aria-describedby": `count-${folder.id}` } : {}),
            active: current
          })
            .on("click", SidebarMessage.ClickedLink()).children(
              icon(h, iconName),
              h.span.class("nav-label").children(label),
              counted && h.span.class("nav-count").attr("aria-hidden", "true").children(folder.itemCount.toLocaleString()),
              counted && h.span.id(`count-${folder.id}`).attr("hidden", "").children(t.itemCount(folder.itemCount))
            )
        }
        const link: Anchor = (href, iconName, label, current) => nav.item(h.li.key(href)).children(anchor(href, iconName, label, current))
        return nav.root(h.nav.class("sidebar-nav").attr("aria-label", s.label)).children(
          nav.list(h.ul.class("nav-list")).children(
            link(AppRoute.Library.href(), "inbox", t.everything, route._tag === "Library" && q === ""),
            link(AppRoute.Pinned.href(), "pin", t.pinned, route._tag === "Pinned"),
            link(AppRoute.Later.href(), "later", t.later, route._tag === "Later"),
            link(AppRoute.Shuffle.href(), "shuffle", t.shuffle, route._tag === "Shuffle"),
            link(AppRoute.Archive.href(), "archive", t.archive, route._tag === "Archive"),
            link(AppRoute.Trash.href(), "trash", t.trash, route._tag === "Trash"),
            link(AppRoute.Settings.href(), "settings", t.settings, route._tag === "Settings" || route._tag === "SettingsPage")
          ),
          h.div.class("nav-section").attrs({ role: "group", "aria-labelledby": "nav-folders" }).children(
            // Dropping a folder on the heading moves it to the top level.
            h.div.class("nav-heading", model.dropOn === top && "drop-here")
              .dropTarget({ accepts: [DragType.folder], dropEffect: "move" })
              .on("drop", ({ data }) => SidebarMessage.Dropped({ target: null, data }))
              .on("dragenter", SidebarMessage.DraggedOver({ target: null }))
              .on("dragleave", SidebarMessage.DraggedOut({ target: null }))
              .children(
              h.h2.id("nav-folders").children(t.folders),
              IconButton(h, {
                key: "new-folder",
                props: { label: t.newFolder, icon: "plus", small: true, side: "right" },
                onEmit: { Pressed: () => SidebarMessage.ClickedNewFolder({ parentId: null }) }
              })
            ),
            nav.list(h.ul.class("nav-list")).children(folderItems(h, folders, route, model, anchor))
          ),
          tags.length > 0 && h.div.class("nav-section").attrs({ role: "group", "aria-labelledby": "nav-tags" }).children(
            h.div.class("nav-heading").children(h.h2.id("nav-tags").children(t.tags)),
            nav.list(h.ul.class("nav-list")).children(
              tagTree(tags).map(({ tag, label, depth }) =>
                nav.item(h.li.key(`tag:${tag.name}`).class("folder").style({ "--depth": String(depth) })).children(
                  anchor(AppRoute.Library.href({ search: { q: `tag:${tag.name}` } }), tag.personCount > 0 ? "hash" : "sparkles", label, q === `tag:${tag.name}`)
                )
              )
            )
          ),
          folderDialog(h, model.editing)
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

/**
 * Tags in tree order: `dev/rust` sits under `dev`, labelled `rust`. A nested
 * tag whose parent isn't a tag itself shows its whole name at the top.
 */
const tagTree = <T extends { readonly name: string }>(tags: ReadonlyArray<T>) => {
  const names = new Set(tags.map((tag) => tag.name))
  const sorted = [...tags].sort((a, b) => {
    const left = a.name.split("/")
    const right = b.name.split("/")
    for (let i = 0; i < Math.min(left.length, right.length); i++) {
      if (left[i] !== right[i]) return left[i]!.localeCompare(right[i]!)
    }
    return left.length - right.length
  })
  return sorted.map((tag) => {
    const parts = tag.name.split("/")
    let depth = 0
    let parent = ""
    for (let i = 1; i < parts.length; i++) {
      const prefix = parts.slice(0, i).join("/")
      if (names.has(prefix)) {
        depth++
        parent = prefix
      }
    }
    return { tag, label: parent === "" ? tag.name : tag.name.slice(parent.length + 1), depth }
  })
}

type H = Html.H<SidebarMessage>
type Model = typeof SidebarModel.Type

const dialogText = (editing: Editing) => {
  switch (editing._tag) {
    case "New":
      return { title: editing.parentId === null ? t.newFolder : s.newSubfolder, label: t.folderName, placeholder: "", save: s.create }
    case "Rename":
      return { title: s.renameFolder, label: t.folderName, placeholder: "", save: strings.save }
    case "Search":
      return { title: s.editSearch, label: s.smartSearch, placeholder: t.searchPlaceholder, save: strings.save }
    case "None":
      return null
  }
}

/** Naming a new folder, renaming one, or editing a smart folder's search, in one small dialog. */
const folderDialog = (h: H, editing: Editing) => {
  const text = dialogText(editing)
  const value = editing._tag === "None" ? "" : editing.name
  return Dialog(h, {
    props: { open: text !== null },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => SidebarMessage.CancelledFolder(),
      Settled: () => undefined
    },
    view: (dialog) =>
      h.div.class("dialog-root").children(dialog.portal(h.div)?.children(
        dialog.backdrop(h.div.class("dialog-backdrop")),
        dialog.viewport(h.div.class("dialog-viewport")).children(
          dialog.popup(h.div.class("dialog", "small")).children(
            dialog.title(h.h2).children(text?.title ?? ""),
            Form(h, {
              onEmit: { Submitted: () => SidebarMessage.SubmittedFolder() },
              view: (form) =>
                form.root(h.form.class("stack")).children(
                  Field(h, {
                    view: (field) =>
                      field.root(h.div.class("field")).children(
                        field.label(h.label.class("visually-hidden")).children(text?.label ?? ""),
                        Input(h, {
                          element: dialog.initialFocus(field.control(h.input.class("input").attrs({ placeholder: text?.placeholder || (text?.label ?? ""), autocomplete: "off" }))),
                          props: { value },
                          onUpdate: ({ value }) => SidebarMessage.UpdatedFolderName({ name: value })
                        })
                      )
                  }),
                  h.div.class("dialog-actions").children(
                    Button(h, { element: dialog.close(h.button.class("button")) }).children(strings.cancel),
                    Button(h, { element: h.button.class("button", "primary"), props: { type: "submit", disabled: value.trim() === "", focusableWhenDisabled: true } }).children(text?.save ?? "")
                  )
                )
            })
          )
        )
      ))
  })
}

/** A sidebar link. A folder's link shows its count and drags the folder. */
type Anchor = (href: string, iconName: IconName, label: string, current: boolean, folder?: Folder) => View.Content<SidebarMessage>

/** Folders as nested rows, each with its ⋯ menu. */
const folderItems = (h: H, folders: ReadonlyArray<Folder>, route: AppRoute, model: Model, anchor: Anchor) => {
  const currentId = route._tag === "Folder" ? route.params.id : null
  return folderOptions(folders).map(({ folder, depth }) => {
    const current = folder.id === currentId
    const row = anchor(AppRoute.Folder.href({ params: { id: folder.id } }), folder.query === null ? "folder" : "folderSearch", folder.name, current, folder)
    const li = h.li.key(folder.id).class("folder", model.dropOn === folder.id && "drop-here").style({ "--depth": String(depth) })
    // Nothing is filed in a smart folder, so it takes no drops.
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

const folderActions = [
  { value: "rename", label: s.rename, icon: "pencil" },
  { value: "subfolder", label: s.newSubfolder, icon: "folderPlus" },
  { value: "delete", label: s.deleteFolder, icon: "trash" }
] as const

/** Nothing goes inside a smart folder, so it offers its search instead of a subfolder. */
const smartFolderActions = [
  { value: "rename", label: s.rename, icon: "pencil" },
  { value: "search", label: s.editSearch, icon: "search" },
  { value: "delete", label: s.deleteFolder, icon: "trash" }
] as const

/** Rename, add a subfolder or edit the search, or delete, from the folder's ⋯ button or a right click on its row. */
const folderMenu = (h: H, folder: Folder, row: View.Content<SidebarMessage>, current: boolean, open: boolean, tip: boolean) => {
  const actions = folder.query === null ? folderActions : smartFolderActions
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
                element: tooltip.trigger(h.button.class("icon-button", "small", "row-menu").attrs({ "aria-label": s.folderActions(folder.name) }))
              }).children(icon(h, "ellipsis")),
              tooltip.positioner(h.div.class("tooltip-positioner")).children(
                tooltip.popup(h.div.class("tooltip")).children(tooltipContent(h, s.more))
              )
            )
        }),
        menu.positioner(h.div.class("menu-positioner")).children(
          menu.popup(h.div.class("menu")).children(
            actions.map(({ value, label, icon: name }) =>
              menu.item({ element: h.div.class("menu-item", value === "delete" && "danger"), value }).children(icon(h, name), label)
            )
          )
        )
      )
  })
}
