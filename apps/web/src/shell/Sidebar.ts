import type { Folder, TagSummary } from "@aruvi/core/domain/Item"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Router, UiSchema } from "effect/ui"
import { Html, HtmlKeyboard } from "effect/ui/html"
import { icon, type IconName } from "../components/Icons.ts"
import { folderOptions } from "../pages/ItemPage.ts"
import { AppRoute } from "../routes.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import { CreateFolder, DeleteFolder, PromoteTag, UpdateFolder } from "../services/Commands.ts"
import { ListFolders, ListTags } from "../services/Library.ts"
import { strings } from "../strings.ts"

const t = strings.library
const s = strings.sidebar
const AppNavigation = Router.navigable(AppRoute)

export const SidebarEvents = UiSchema.TaggedEnum({
  RequestedSignOut: {},
  Navigated: {}
})

const Editing = Schema.Union([
  Schema.TaggedStruct("None", {}),
  Schema.TaggedStruct("New", { parentId: Schema.NullOr(Schema.String), name: Schema.String }),
  Schema.TaggedStruct("Rename", { id: Schema.String, name: Schema.String })
])
type Editing = typeof Editing.Type

const SidebarMessage = UiSchema.TaggedEnum({
  ClickedNewFolder: { parentId: Schema.NullOr(Schema.String) },
  ClickedRenameFolder: { id: Schema.String, name: Schema.String },
  UpdatedFolderName: { name: Schema.String },
  SubmittedFolder: {},
  CancelledFolder: {},
  ClickedFolderMenu: { id: Schema.String },
  ClickedDeleteFolder: { id: Schema.String, current: Schema.Boolean },
  ClickedKeepTag: { name: Schema.String },
  ClickedSignOut: {},
  ClickedLink: {},
  CreatedFolder: { id: Schema.NullOr(Schema.String) }
})
type SidebarMessage = typeof SidebarMessage.Type

const SidebarModel = Schema.Struct({ editing: Editing, menuFor: Schema.NullOr(Schema.String) })

export const Sidebar = Html.component({
  name: "Sidebar",
  props: Schema.Struct({ route: AppRoute, userName: Schema.String, isAdmin: Schema.Boolean }),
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
      ClickedRenameFolder: ({ id, name }) => $.set({ editing: { _tag: "Rename", id, name }, menuFor: null }),
      UpdatedFolderName: ({ name }) =>
        $.evolve({ editing: (editing) => editing._tag === "None" ? editing : { ...editing, name } }),
      SubmittedFolder: () => {
        const editing = $.model.editing
        if (editing._tag === "None") return $.model
        const name = editing.name.trim()
        const done = $.evolve({ editing: { _tag: "None" } })
        if (name === "") return done
        return editing._tag === "New"
          ? done.run(CreateFolder.make({ name, parentId: editing.parentId }).pipe(Command.map((id) => SidebarMessage.CreatedFolder({ id }))))
          : done.run(UpdateFolder.make({ id: editing.id, name }).pipe(Command.asNoop))
      },
      CreatedFolder: ({ id }) =>
        id === null ? $.model : $.run(AppNavigation.Folder.push({ params: { id }, search: {} }).pipe(Command.asNoop)),
      CancelledFolder: () => $.evolve({ editing: { _tag: "None" } }),
      ClickedFolderMenu: ({ id }) => $.evolve({ menuFor: (current) => current === id ? null : id }),
      ClickedDeleteFolder: ({ id, current }) => {
        const step = $.evolve({ menuFor: null }).run(DeleteFolder.make({ id }).pipe(Command.asNoop))
        return current ? step.run(AppNavigation.Library.push({ search: {} }).pipe(Command.asNoop)) : step
      },
      ClickedKeepTag: ({ name }) => $.run(PromoteTag.make({ name }).pipe(Command.asNoop)),
      ClickedSignOut: () => $.emit(SidebarEvents.RequestedSignOut()),
      ClickedLink: () => $.emit(SidebarEvents.Navigated())
    }),
  view: (h, model) => {
    const route = h.props.route
    const folders = AsyncResult.isSuccess(h.queries.folders) ? h.queries.folders.value : []
    const tags = AsyncResult.isSuccess(h.queries.tags) ? h.queries.tags.value : []
    const q = route._tag === "Library" || route._tag === "Folder" || route._tag === "Archive" || route._tag === "Trash" ? route.search.q ?? "" : ""
    return h.nav.class("sidebar-nav").attr("aria-label", s.label).children(
      h.ul.class("nav-list").children(
        navLink(h, AppRoute.Library.href(), "inbox", t.everything, route._tag === "Library" && q === ""),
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
      tagSection(h, s.yourTags, tags.filter((tag) => tag.personCount > 0), "person", q),
      tagSection(h, s.aiTags, tags.filter((tag) => tag.aiCount > 0), "ai", q),
      h.ul.class("nav-list", "nav-footer").children(
        navLink(h, AppRoute.Settings.href(), "settings", t.settings, route._tag === "Settings"),
        h.props.isAdmin && navLink(h, AppRoute.Admin.href(), "shield", t.admin, route._tag === "Admin"),
        h.li.class("account").children(
          h.span.class("account-name").children(h.props.userName),
          h.button.class("icon-button").attrs({ type: "button", "aria-label": strings.auth.signOut, title: strings.auth.signOut })
            .on("click", SidebarMessage.ClickedSignOut()).children(icon(h, "logOut"))
        )
      )
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(ListFolders.layer, ListTags.layer, CreateFolder.layer, UpdateFolder.layer, DeleteFolder.layer, PromoteTag.layer).pipe(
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

const folderForm = (h: H, name: string, label: string) =>
  h.form.class("folder-form").on("submit", SidebarMessage.SubmittedFolder()).children(
    h.label.class("visually-hidden").attr("for", "folder-name").children(label),
    h.input.class("input", "small").id("folder-name").attrs({ placeholder: t.folderName, autofocus: "", autocomplete: "off" })
      .value(name)
      .on("input", ({ value }) => SidebarMessage.UpdatedFolderName({ name: value }))
      .on("keydown", HtmlKeyboard.shortcuts([{ key: "Escape", message: SidebarMessage.CancelledFolder(), whileTyping: true }]))
      .on("blur", SidebarMessage.SubmittedFolder())
  )

const folderTree = (h: H, folders: ReadonlyArray<Folder>, route: typeof AppRoute.Type, model: Model) => {
  const currentId = route._tag === "Folder" ? route.params.id : null
  return h.ul.class("folder-list").children(
    folderOptions(folders).map(({ folder, depth }) => {
      const current = folder.id === currentId
      const editing = model.editing
      return h.li.key(folder.id).class("folder").style({ "--depth": String(depth) }).children(
        editing._tag === "Rename" && editing.id === folder.id
          ? folderForm(h, editing.name, s.renameFolder)
          : h.div.class("folder-row").children(
            h.a.class("nav-link").attrs({
              href: AppRoute.Folder.href({ params: { id: folder.id } }),
              ...(current ? { "aria-current": "page" } : {})
            }).on("click", SidebarMessage.ClickedLink()).children(
              icon(h, "folder"),
              h.span.class("nav-label").children(folder.name),
              folder.itemCount > 0 && h.span.class("count").children(String(folder.itemCount))
            ),
            h.button.class("icon-button", "small", "row-menu").attrs({
              type: "button",
              "aria-label": s.folderActions(folder.name),
              "aria-expanded": `${model.menuFor === folder.id}`
            }).on("click", SidebarMessage.ClickedFolderMenu({ id: folder.id })).children(icon(h, "ellipsis"))
          ),
        model.menuFor === folder.id && h.div.class("folder-menu").children(
          h.button.class("button", "quiet", "small").attr("type", "button")
            .on("click", SidebarMessage.ClickedRenameFolder({ id: folder.id, name: folder.name })).children(s.rename),
          h.button.class("button", "quiet", "small").attr("type", "button")
            .on("click", SidebarMessage.ClickedNewFolder({ parentId: folder.id })).children(s.newSubfolder),
          h.button.class("button", "quiet", "small", "danger").attr("type", "button")
            .on("click", SidebarMessage.ClickedDeleteFolder({ id: folder.id, current })).children(s.deleteFolder)
        ),
        editing._tag === "New" && editing.parentId === folder.id && folderForm(h, editing.name, s.newSubfolder)
      )
    })
  )
}

const tagSection = (h: H, title: string, tags: ReadonlyArray<TagSummary>, kind: "person" | "ai", q: string) =>
  tags.length === 0
    ? null
    : h.div.class("nav-section").children(
      h.div.class("nav-heading").children(h.h2(kind === "ai" ? [icon(h, "sparkles"), title] : title)),
      h.ul.class("tag-nav").children(
        tags.map((tag) =>
          h.li.key(tag.name).children(
            h.a.class("nav-link", "tag-link").attrs({
              href: AppRoute.Library.href({ search: { q: `tag:${tag.name}` } }),
              ...(q === `tag:${tag.name}` ? { "aria-current": "page" } : {})
            }).on("click", SidebarMessage.ClickedLink()).children(
              h.span.class("hash").attr("aria-hidden", "true").children("#"),
              h.span.class("nav-label").children(tag.name),
              h.span.class("count").children(String(kind === "ai" ? tag.aiCount : tag.personCount))
            ),
            kind === "ai" && h.button.class("icon-button", "small", "row-menu").attrs({
              type: "button",
              "aria-label": strings.item.keepTag(tag.name),
              title: strings.item.keepTag(tag.name)
            }).on("click", SidebarMessage.ClickedKeepTag({ name: tag.name })).children(icon(h, "check"))
          )
        )
      )
    )
