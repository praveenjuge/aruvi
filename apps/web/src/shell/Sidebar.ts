import type { Folder, TagSummary } from "@aruvi/api/domain/Item"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Router, UiSchema } from "effect/ui"
import { Html, HtmlKeyboard } from "effect/ui/html"
import { Menu } from "effect/ui/kit"
import { icon, type IconName } from "../components/Icons.ts"
import { folderOptions } from "../pages/ItemPage.ts"
import { AppRoute } from "../routes.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import { CreateFolder, DeleteFolder, UpdateFolder } from "../services/Commands.ts"
import { ListFolders, ListTags } from "../services/Library.ts"
import { strings } from "../strings.ts"

const t = strings.library
const s = strings.sidebar
const AppNavigation = Router.navigable(AppRoute)

const SidebarEvents = UiSchema.TaggedEnum({
  RequestedSignOut: {},
  Navigated: {}
})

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
  ClickedSignOut: {},
  ClickedLink: {},
  CreatedFolder: { id: Schema.NullOr(Schema.String) }
})
type SidebarMessage = typeof SidebarMessage.Type

const SidebarModel = Schema.Struct({ editing: Editing, menuFor: Schema.NullOr(Schema.String) })

export const Sidebar = Html.component({
  name: "Sidebar",
  props: Schema.Struct({ route: AppRoute, isAdmin: Schema.Boolean }),
  model: SidebarModel,
  message: SidebarMessage,
  events: SidebarEvents,
  queries: {
    folders: { query: ListFolders, args: () => ({}) },
    tags: { query: ListTags, args: () => ({}) }
  }
}).make({
  init: () => ({ editing: { _tag: "None" as const }, menuFor: null }),
  update: ($, message) =>
    SidebarMessage.match(message, {
      ClickedNewFolder: ({ parentId }) => $.set({ editing: { _tag: "New", parentId, name: "" }, menuFor: null }),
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
        if (action === "rename") return $.set({ editing: { _tag: "Rename", id, name }, menuFor: null })
        if (action === "search") return $.set({ editing: { _tag: "Search", id, name: query ?? "" }, menuFor: null })
        if (action === "subfolder") return $.set({ editing: { _tag: "New", parentId: id, name: "" }, menuFor: null })
        const step = $.evolve({ menuFor: null }).run(DeleteFolder.make({ id }).pipe(Command.asNoop))
        return current ? step.run(AppNavigation.Library.push({ search: {} }).pipe(Command.asNoop)) : step
      },
      ClickedSignOut: () => $.emit(SidebarEvents.RequestedSignOut()),
      ClickedLink: () => $.emit(SidebarEvents.Navigated())
    }),
  view: (h, model) => {
    const route = h.props.route
    const folders = AsyncResult.isSuccess(h.queries.folders) ? h.queries.folders.value : []
    const tags = AsyncResult.isSuccess(h.queries.tags) ? h.queries.tags.value : []
    const q = route._tag === "Library" || route._tag === "Folder" || route._tag === "Later" || route._tag === "Archive" || route._tag === "Trash" ? route.search.q ?? "" : ""
    return h.nav.class("sidebar-nav").attr("aria-label", s.label).children(
      h.ul.class("nav-list").children(
        navLink(h, AppRoute.Add.href(), "plus", t.add, route._tag === "Add"),
        navLink(h, AppRoute.Library.href(), "inbox", t.everything, route._tag === "Library" && q === ""),
        navLink(h, AppRoute.Later.href(), "later", t.later, route._tag === "Later"),
        navLink(h, AppRoute.Archive.href(), "archive", t.archive, route._tag === "Archive"),
        navLink(h, AppRoute.Trash.href(), "trash", t.trash, route._tag === "Trash"),
        navLink(h, AppRoute.Activity.href(), "activity", t.activity, route._tag === "Activity")
      ),
      h.div.class("nav-section").children(
        h.div.class("nav-heading").children(
          h.h2(t.folders),
          h.button.class("icon-button", "small").attrs({ type: "button", "aria-label": t.newFolder, title: t.newFolder })
            .on("click", SidebarMessage.ClickedNewFolder({ parentId: null })).children(icon(h, "folderPlus"))
        ),
        model.editing._tag === "New" && model.editing.parentId === null && folderForm(h, model.editing.name, t.newFolder),
        folderTree(h, folders, route, model)
      ),
      tagSection(h, tags, q),
      h.ul.class("nav-list", "nav-footer").children(
        navLink(h, AppRoute.Settings.href(), "settings", t.settings, route._tag === "Settings"),
        h.props.isAdmin && navLink(h, AppRoute.Admin.href(), "shield", t.admin, route._tag === "Admin"),
        h.li(
          h.button.class("nav-link").attr("type", "button").on("click", SidebarMessage.ClickedSignOut())
            .children(icon(h, "logOut"), h.span(strings.auth.signOut))
        )
      )
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(ListFolders.layer, ListTags.layer, CreateFolder.layer, UpdateFolder.layer, DeleteFolder.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)

type H = Html.H<SidebarMessage>
type Model = typeof SidebarModel.Type

const navLink = (h: H, href: string, iconName: IconName, label: string, current: boolean) =>
  h.li.key(href).children(
    h.a.class("nav-link").attrs({ href, ...(current ? { "aria-current": "page" } : {}) })
      .on("click", SidebarMessage.ClickedLink()).children(icon(h, iconName), h.span(label))
  )

const folderForm = (h: H, name: string, label: string, placeholder: string = t.folderName) =>
  h.form.class("folder-form").on("submit", SidebarMessage.SubmittedFolder()).children(
    h.label.class("visually-hidden").attr("for", "folder-name").children(label),
    h.input.class("input", "small").id("folder-name").attrs({ placeholder, autofocus: "", autocomplete: "off" })
      .value(name)
      .on("input", ({ value }) => SidebarMessage.UpdatedFolderName({ name: value }))
      .on("keydown", HtmlKeyboard.shortcuts([{ key: "Escape", message: SidebarMessage.CancelledFolder(), whileTyping: true }]))
      .on("blur", SidebarMessage.SubmittedFolder())
  )

const folderTree = (h: H, folders: ReadonlyArray<Folder>, route: AppRoute, model: Model) => {
  const currentId = route._tag === "Folder" ? route.params.id : null
  return h.ul.class("folder-list").children(
    folderOptions(folders).map(({ folder, depth }) => {
      const current = folder.id === currentId
      const editing = model.editing
      return h.li.key(folder.id).class("folder").style({ "--depth": String(depth) }).children(
        editing._tag === "Rename" && editing.id === folder.id
          ? folderForm(h, editing.name, s.renameFolder)
          : editing._tag === "Search" && editing.id === folder.id
          ? folderForm(h, editing.name, s.smartSearch, t.searchPlaceholder)
          : h.div.class("folder-row").children(
            h.a.class("nav-link").attrs({
              href: AppRoute.Folder.href({ params: { id: folder.id } }),
              ...(current ? { "aria-current": "page" } : {})
            }).on("click", SidebarMessage.ClickedLink()).children(
              icon(h, folder.query === null ? "folder" : "folderSearch"),
              h.span.class("nav-label").children(folder.name)
            ),
            folderMenu(h, folder, current, model.menuFor === folder.id)
          ),
        editing._tag === "New" && editing.parentId === folder.id && folderForm(h, editing.name, s.newSubfolder)
      )
    })
  )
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

/** Rename, add a subfolder or edit the search, or delete, from the folder's ⋯ button. */
const folderMenu = (h: H, folder: Folder, current: boolean, open: boolean) => {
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
      h.div.class("dialog-root").children(
        menu.trigger({
          element: h.button.class("icon-button", "small", "row-menu").attrs({ "aria-label": s.folderActions(folder.name) })
        }).children(icon(h, "ellipsis")),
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

/** Every tag in one list. A tag only AI has added shows a sparkle instead of `#`. */
const tagSection = (h: H, tags: ReadonlyArray<TagSummary>, q: string) =>
  tags.length === 0
    ? null
    : h.div.class("nav-section").children(
      h.div.class("nav-heading").children(h.h2(t.tags)),
      h.ul.class("nav-list").children(
        tags.map((tag) =>
          h.li.key(tag.name).children(
            h.a.class("nav-link").attrs({
              href: AppRoute.Library.href({ search: { q: `tag:${tag.name}` } }),
              ...(q === `tag:${tag.name}` ? { "aria-current": "page" } : {})
            }).on("click", SidebarMessage.ClickedLink()).children(
              tag.personCount > 0 ? icon(h, "hash") : icon(h, "sparkles"),
              h.span.class("nav-label").children(tag.name)
            )
          )
        )
      )
    )
