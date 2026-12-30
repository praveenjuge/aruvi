import type { Folder } from "@aruvi/api/domain/Item"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Head, Router, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { appBar, searchField } from "../components/AppBar.ts"
import { emptyState } from "../components/EmptyState.ts"
import { editingFor, folderActions, folderDialog, FolderEditing, newFolder, notEditing, saveFolder } from "../components/FolderEditor.ts"
import { folderIcon, folderPath, folderTone } from "../components/Folders.ts"
import { icon } from "../components/Icons.ts"
import { RowMenu } from "../components/RowMenu.ts"
import { FocusSearch, searchKey } from "../components/SearchKey.ts"
import { ViewMenu } from "../components/ViewMenu.ts"
import { AppRoute } from "../routes.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import { CreateFolder, DeleteFolder, UpdateFolder } from "../services/Commands.ts"
import { FolderOrder, FoldersSort } from "../services/Layout.ts"
import { ListFolders } from "../services/Library.ts"
import { strings } from "../strings.ts"
import { FolderSuggestions } from "./settings/FolderSuggestions.ts"
import { loaded, settingsSection } from "./settings/Parts.ts"

const t = strings.folders
const AppNavigation = Router.navigable(AppRoute)
const SEARCH = "folder-search"

const FoldersMessage = UiSchema.TaggedEnum({
  UpdatedFind: { text: Schema.String },
  PressedSearch: {},
  PickedSort: { value: Schema.String },
  ClickedNew: {},
  PickedAction: { action: Schema.String, id: Schema.String, name: Schema.String, query: Schema.NullOr(Schema.String) },
  UpdatedText: { text: Schema.String },
  Submitted: {},
  Closed: {},
  Created: { id: Schema.NullOr(Schema.String) }
})
type H = Html.H<typeof FoldersMessage.Type>

export const FoldersPage = Html.component({
  name: "FoldersPage",
  model: Schema.Struct({ find: Schema.String, editing: FolderEditing }),
  message: FoldersMessage,
  queries: { folders: { query: ListFolders, args: () => ({}) } },
  reads: { sort: FoldersSort }
}).make({
  init: () => ({ find: "", editing: notEditing }),
  update: {
    UpdatedFind: ($, { text }) => $.evolve({ find: text }),
    PressedSearch: ($) => $.run(FocusSearch.make({ id: SEARCH })),
    PickedSort: ($, { value }) => $.run(FoldersSort.set(FolderOrder.literals.find((order) => order === value) ?? "used")),
    ClickedNew: ($) => $.evolve({ editing: newFolder(null) }),
    PickedAction: ($, { action, ...folder }) => {
      const editing = editingFor(action, folder)
      return editing === undefined ? $.run(DeleteFolder.make({ id: folder.id }).pipe(Command.asNoop)) : $.evolve({ editing })
    },
    UpdatedText: ($, { text }) => $.evolve({ editing: (editing) => ({ ...editing, text }) }),
    Submitted: ($) => {
      const { editing } = $.model
      return editing.text.trim() === ""
        ? $.model
        : $.evolve({ editing: { ...editing, open: false } }).run(saveFolder(editing, (id) => FoldersMessage.Created({ id })))
    },
    Closed: ($) => $.evolve({ editing: (editing) => ({ ...editing, open: false }) }),
    Created: ($, { id }) => id === null ? $.model : $.run(AppNavigation.Folder.push({ params: { id }, search: {} }).pipe(Command.asNoop))
  },
  subscriptions: () => [searchKey(FoldersMessage.PressedSearch())],
  head: () => [Head.title(strings.library.folders)],
  view: (h, model) =>
    h.div.class("screen").children(
      appBar(h, {
        title: strings.library.folders,
        titleId: "folders-title",
        search: searchField(h, { id: SEARCH, value: model.find, label: t.find, placeholder: t.find, onUpdate: (text) => FoldersMessage.UpdatedFind({ text }) }),
        actions: [ViewMenu(h, {
          key: "view",
          props: {
            groups: [{
              name: "sort",
              label: strings.library.sort,
              value: h.reads.sort,
              options: FolderOrder.literals.map((value) => ({ value, label: t.sorts[value] }))
            }],
            actions: [{ value: "new", label: strings.library.newFolder, icon: "folderPlus" }]
          },
          onEmit: {
            Picked: ({ value }) => FoldersMessage.PickedSort({ value }),
            Chose: () => FoldersMessage.ClickedNew()
          }
        })]
      }),
      h.section.class("library", "places").attr("aria-labelledby", "folders-title").children(
        loaded(h, h.queries.folders, (folders) => folderGrid(h, folders, model.find.trim().toLowerCase(), h.reads.sort)),
        AsyncResult.isSuccess(h.queries.folders) && settingsSection(
          h,
          { id: "folder-ideas", title: strings.tags.suggestions },
          h.div.class("settings-card").children(FolderSuggestions(h, { key: "suggestions" }))
        )
      ),
      folderDialog(h, model.editing, {
        text: (text) => FoldersMessage.UpdatedText({ text }),
        submit: FoldersMessage.Submitted(),
        close: FoldersMessage.Closed()
      })
    )
}).pipe(
  Component.provide(
    Layer.mergeAll(ListFolders.layer, CreateFolder.layer, UpdateFolder.layer, DeleteFolder.layer, FocusSearch.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)

const inOrder: Record<typeof FolderOrder.Type, (a: Folder, b: Folder) => number> = {
  used: (a, b) => b.itemCount - a.itemCount || a.name.localeCompare(b.name),
  name: (a, b) => a.name.localeCompare(b.name),
  newest: (a, b) => b.createdAt - a.createdAt
}

const folderGrid = (h: H, folders: ReadonlyArray<Folder>, find: string, sort: typeof FolderOrder.Type) => {
  if (folders.length === 0) {
    return emptyState(h, {
      icon: "folders",
      title: t.empty,
      hint: t.emptyHint,
      action: h.button.class("button", "primary").attr("type", "button").on("click", FoldersMessage.ClickedNew())
        .children(icon(h, "plus"), strings.library.newFolder)
    })
  }
  const found = folders.filter((folder) => folderPath(folders, folder.id).toLowerCase().includes(find)).sort(inOrder[sort])
  if (found.length === 0) return emptyState(h, { icon: "search", title: strings.library.noResults })
  return h.ul.class("place-grid").children(found.map((folder) => {
    const parent = folder.parentId === null ? "" : folderPath(folders, folder.parentId)
    return h.li.key(folder.id).class("place", folderTone(folder.id)).children(
      h.span.class("place-icon").children(icon(h, folderIcon(folder))),
      h.div.class("place-text").children(
        h.a.class("place-name").attr("href", AppRoute.Folder.href({ params: { id: folder.id } })).children(folder.name),
        h.span.class("place-meta").children(
          [parent, folder.query === null ? "" : t.smart, strings.library.itemCount(folder.itemCount)].filter((part) => part !== "").join(" · ")
        )
      ),
      RowMenu(h, {
        key: `more-${folder.id}`,
        props: {
          label: strings.sidebar.folderActions(folder.name),
          groups: [folderActions(folder).filter(({ danger }) => danger !== true), folderActions(folder).filter(({ danger }) => danger === true)]
            .map((items) => ({ items }))
        },
        onEmit: {
          Picked: ({ value }) => FoldersMessage.PickedAction({ action: value, id: folder.id, name: folder.name, query: folder.query })
        }
      })
    )
  }))
}
