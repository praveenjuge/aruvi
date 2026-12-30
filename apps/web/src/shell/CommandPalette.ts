import type { Folder, Item, TagSummary } from "@aruvi/api/domain/Item"
import { looksLikeUrl } from "@aruvi/api/urls"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Router, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Combobox, Dialog } from "effect/ui/kit"
import { icon, type IconName } from "../components/Icons.ts"
import { keycaps, modKey, type ShortcutRow } from "../components/Shortcuts.ts"
import { itemTitle } from "../components/ItemViews.ts"
import { filingFolder, folderOptions } from "../components/Folders.ts"
import { PaletteMode } from "../pages/LibraryPage.ts"
import { AppRoute } from "../routes.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import {
  CreateFolder,
  SaveLink,
  SaveNote,
  TrashItems,
  UndoLast,
  UpdateItems,
  UpdateSettings
} from "../services/Commands.ts"
import { FindLink, ListFolders, ListTags, QuickSearch } from "../services/Library.ts"
import { strings } from "../strings.ts"

const t = strings.palette
const AppNavigation = Router.navigable(AppRoute)

const PaletteEvents = UiSchema.TaggedEnum({
  Closed: {},
  ChangedMode: { mode: PaletteMode }
})

const PaletteMessage = UiSchema.TaggedEnum({
  UpdatedText: { text: Schema.String },
  Picked: { value: Schema.String },
  RequestedClose: {},
  CreatedFolderToMove: { id: Schema.NullOr(Schema.String) },
  CreatedNote: { id: Schema.NullOr(Schema.String) },
  SavedLink: { id: Schema.NullOr(Schema.String) }
})
type PaletteMessage = typeof PaletteMessage.Type

interface Option {
  readonly value: string
  readonly label: string
  readonly group: string
}

const scopeFolder = (route: AppRoute, folders: ReadonlyArray<Folder>) =>
  filingFolder(route._tag === "Folder" ? route.params.id : null, folders)

export const CommandPalette = Html.component({
  name: "CommandPalette",
  props: Schema.Struct({
    open: Schema.Boolean,
    mode: PaletteMode,
    route: AppRoute,
    targets: Schema.Array(Schema.String)
  }),
  model: Schema.Struct({ text: Schema.String, navigating: Schema.Boolean }),
  message: PaletteMessage,
  events: PaletteEvents,
  queries: {
    folders: { query: ListFolders, args: () => ({}) },
    tags: { query: ListTags, args: () => ({}) },
    matches: {
      query: QuickSearch,
      debounce: "150 millis",
      args: ({ props, model }) =>
        props.open && props.mode === "all" && model.text.trim().length > 1 && !looksLikeUrl(model.text)
          ? { q: model.text.trim() }
          : undefined
    },
    existing: {
      query: FindLink,
      debounce: "150 millis",
      args: ({ props, model }) => props.open && props.mode === "all" && looksLikeUrl(model.text) ? { url: model.text.trim() } : undefined
    }
  }
}).make({
  init: () => ({ text: "", navigating: false }),
  update: ($, message) => {
    const close = $.set({ text: "", navigating: false }).emit(PaletteEvents.Closed())
    // Closing to another page leaves focus to it, instead of returning it to where the palette opened.
    const leave = $.set({ text: "", navigating: true }).emit(PaletteEvents.Closed())
    const targets = $.props.targets
    const folders = AsyncResult.isSuccess($.queries.folders) ? $.queries.folders.value : []
    return PaletteMessage.match(message, {
      UpdatedText: ({ text }) => $.evolve({ text }),
      RequestedClose: () => close,
      CreatedFolderToMove: ({ id }) =>
        id === null ? $.model : $.run(UpdateItems.make({ ids: targets, patch: { folderId: id } }).pipe(Command.asNoop)),
      CreatedNote: ({ id }) =>
        id === null ? $.model : $.run(AppNavigation.Item.push({ params: { id }, search: { edit: "note" } }).pipe(Command.asNoop)),
      SavedLink: () => $.model,
      Picked: ({ value }) => {
        const [kind, ...rest] = value.split(":")
        const arg = rest.join(":")
        switch (kind) {
          case "save":
            return close.run(SaveLink.make({ url: arg, folderId: scopeFolder($.props.route, folders) }).pipe(Command.map((id) => PaletteMessage.SavedLink({ id }))))
          case "note":
            return leave.run(
              SaveNote.make({ title: arg || t.untitledNote, note: "", folderId: scopeFolder($.props.route, folders) }).pipe(
                Command.map((id) => PaletteMessage.CreatedNote({ id }))
              )
            )
          case "search":
            return leave.run(AppNavigation.Library.push({ search: { q: arg } }).pipe(Command.asNoop))
          case "open":
            return leave.run(AppNavigation.Item.push({ params: { id: arg }, search: {} }).pipe(Command.asNoop))
          case "go":
            return leave.run(
              (arg === "pinned"
                ? AppNavigation.Pinned.push({ search: {} })
                : arg === "later"
                ? AppNavigation.Later.push({ search: {} })
                : arg === "archive"
                ? AppNavigation.Archive.push({ search: {} })
                : arg === "trash"
                ? AppNavigation.Trash.push({ search: {} })
                : arg === "folders"
                ? AppNavigation.Folders.push()
                : arg === "tags"
                ? AppNavigation.Tags.push()
                : arg === "add"
                ? AppNavigation.Add.push()
                : arg === "activity"
                ? AppNavigation.SettingsPage.push({ params: { section: "activity" } })
                : arg === "settings"
                ? AppNavigation.Settings.push()
                : AppNavigation.Library.push({ search: {} })).pipe(Command.asNoop)
            )
          case "folder":
            return leave.run(AppNavigation.Folder.push({ params: { id: arg }, search: {} }).pipe(Command.asNoop))
          case "mode":
            return $.evolve({ text: "" }).emit(PaletteEvents.ChangedMode({ mode: arg === "tag" ? "tag" : "move" }))
          case "move":
            return close.run(UpdateItems.make({ ids: targets, patch: { folderId: arg === "" ? null : arg } }).pipe(Command.asNoop))
          case "newfolder":
            return close.run(CreateFolder.make({ name: arg, parentId: null }).pipe(Command.map((id) => PaletteMessage.CreatedFolderToMove({ id }))))
          case "tag":
            return close.run(UpdateItems.make({ ids: targets, patch: { addTags: [arg] } }).pipe(Command.asNoop))
          case "archive":
            return close.run(UpdateItems.make({ ids: targets, patch: { archived: true } }).pipe(Command.asNoop))
          case "later":
            return close.run(UpdateItems.make({ ids: targets, patch: { readLater: true } }).pipe(Command.asNoop))
          case "pin":
            return close.run(UpdateItems.make({ ids: targets, patch: { pinned: true } }).pipe(Command.asNoop))
          case "trash":
            return close.run(TrashItems.make({ ids: targets }).pipe(Command.asNoop))
          case "theme":
            return close.run(UpdateSettings.make({ patch: { theme: arg === "dark" ? "dark" : arg === "light" ? "light" : "system" } }))
          case "undo":
            return close.run(UndoLast.make())
          default:
            return close
        }
      }
    })
  },
  view: (h, model) => {
    const folders = AsyncResult.isSuccess(h.queries.folders) ? h.queries.folders.value : []
    const tags = AsyncResult.isSuccess(h.queries.tags) ? h.queries.tags.value : []
    const matches = AsyncResult.isSuccess(h.queries.matches) ? h.queries.matches.value.items : []
    const existing = AsyncResult.isSuccess(h.queries.existing) ? h.queries.existing.value : null
    const options = optionsFor(h.props.mode, model.text, h.props.targets, folders, tags,
      matches.map((item) => ({ value: `open:${item.id}`, label: itemTitle(item), group: t.groups.items })), existing)
    const placeholder = h.props.mode === "move" ? t.movePlaceholder : h.props.mode === "tag" ? t.tagPlaceholder : t.placeholder
    return Dialog(h, {
      props: { open: h.props.open, finalFocus: !model.navigating },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => PaletteMessage.RequestedClose(),
        Settled: () => undefined
      },
      view: (dialog) =>
        h.div.class("palette-root").children(dialog.portal(h.div)?.children(
          dialog.backdrop(h.div.class("palette-backdrop")),
          dialog.viewport(h.div.class("palette-viewport")).children(
            dialog.popup(h.div.class("palette")).children(
              dialog.title(h.h2.class("visually-hidden")).children(t.title),
              Combobox(h, {
                props: {
                  open: false,
                  inline: true,
                  autoHighlight: true,
                  inputValue: model.text,
                  items: options,
                  filteredItems: options,
                  value: null,
                  placeholder
                },
                onEmit: {
                  RequestedOpen: () => undefined,
                  RequestedClose: () => undefined,
                  Picked: ({ value }) => typeof value === "string" ? PaletteMessage.Picked({ value }) : undefined,
                  RequestedInputValue: ({ inputValue, reason }) =>
                    reason === "item-press" ? undefined : PaletteMessage.UpdatedText({ text: inputValue }),
                  Highlighted: () => undefined,
                  Settled: () => undefined
                },
                view: (combobox) =>
                  h.div.class("palette-body").children(
                    h.div.class("palette-input").children(
                      icon(h, h.props.mode === "move" ? "folder" : h.props.mode === "tag" ? "tag" : "search"),
                      combobox.input(h.input.class("palette-field").attrs({ "aria-label": placeholder, placeholder, autofocus: "" })),
                      h.kbd.class("keycap").attr("aria-hidden", "true").children("Esc")
                    ),
                    combobox.empty(h.div.class("palette-empty")).children(t.noMatches),
                    combobox.list(h.div.class("palette-list")).children(
                      combobox.groups.map((group) =>
                        combobox.group({ element: h.div.class("palette-group").key(group.key ?? ""), group: group.key ?? "" }).children(
                          combobox.groupLabel({ element: h.div.class("palette-group-label"), group: group.key ?? "" }).children(group.key ?? ""),
                          group.items.map((option) => {
                            const keys = shortcutOf(option.value)
                            return combobox.item({ element: h.div.class("palette-item"), value: option.value }).children(
                              icon(h, iconOf(option.value)),
                              h.span.class("palette-label").children(option.label),
                              keys !== undefined && h.span.class("palette-keys").attr("aria-hidden", "true").children(keycaps(h, keys))
                            )
                          })
                        )
                      )
                    ),
                    h.div.class("palette-footer").attr("aria-hidden", "true").children(
                      h.span(h.kbd.class("keycap").children("↑"), h.kbd.class("keycap").children("↓"), t.hintMove),
                      h.span(h.kbd.class("keycap").children("↵"), t.hintPick),
                      h.span(h.kbd.class("keycap").children("Esc"), t.hintClose)
                    )
                  )
              })
            )
          )
        ))
    })
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(
      ListFolders.layer,
      ListTags.layer,
      QuickSearch.layer,
      FindLink.layer,
      SaveLink.layer,
      SaveNote.layer,
      UpdateItems.layer,
      TrashItems.layer,
      CreateFolder.layer,
      UpdateSettings.layer,
      UndoLast.layer
    ).pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))
  )
)

const iconOf = (value: string): IconName => {
  const [kind = "", arg = ""] = value.split(/:(.*)/s)
  switch (kind) {
    case "save": return "link"
    case "note": return "note"
    case "search": return "search"
    case "open": return "fileText"
    case "mode": return arg === "tag" ? "tag" : "folder"
    case "later": return "later"
    case "pin": return "pin"
    case "archive": return "archive"
    case "trash": return "trash"
    case "move": case "folder": return "folder"
    case "newfolder": return "folderPlus"
    case "tag": return "tag"
    case "undo": return "undo"
    case "theme": return arg === "light" ? "sun" : arg === "dark" ? "moon" : "monitor"
    case "go":
      return arg === "add" ? "plus" : arg === "all" ? "inbox" : arg === "pinned" ? "pin" : arg === "later" ? "later" : arg === "archive" ? "archive"
        : arg === "folders" ? "folders" : arg === "tags" ? "tags" : arg === "trash" ? "trash" : arg === "activity" ? "activity" : "settings"
    default: return "command"
  }
}

const shortcutOf = (value: string): Pick<ShortcutRow, "keys" | "sequence"> | undefined => {
  switch (value) {
    case "go:add": return { keys: ["N"] }
    case "go:all": return { keys: ["G", "E"], sequence: true }
    case "go:pinned": return { keys: ["G", "P"], sequence: true }
    case "go:later": return { keys: ["G", "L"], sequence: true }
    case "go:archive": return { keys: ["G", "A"], sequence: true }
    case "go:trash": return { keys: ["G", "T"], sequence: true }
    case "go:settings": return { keys: ["G", "S"], sequence: true }
    case "undo:": return { keys: [modKey, "Z"] }
    default: return undefined
  }
}

const matchesText = (text: string) => {
  const needle = text.trim().toLowerCase()
  return (option: Option) => needle === "" || option.label.toLowerCase().includes(needle)
}

const optionsFor = (
  mode: PaletteMode,
  text: string,
  targets: ReadonlyArray<string>,
  folders: ReadonlyArray<Folder>,
  tags: ReadonlyArray<TagSummary>,
  matches: ReadonlyArray<Option>,
  existing: Item | null
): ReadonlyArray<Option> => {
  const trimmed = text.trim()
  const filter = matchesText(trimmed)
  if (mode === "move") {
    const list: Array<Option> = [
      { value: "move:", label: t.noFolder, group: t.groups.folders },
      ...folderOptions(folders, { filing: true }).map(({ folder, depth }) => ({
        value: `move:${folder.id}`,
        label: `${"› ".repeat(depth)}${folder.name}`,
        group: t.groups.folders
      }))
    ]
    const create: Array<Option> = trimmed !== "" && !folders.some((f) => f.query === null && f.name.toLowerCase() === trimmed.toLowerCase())
      ? [{ value: `newfolder:${trimmed}`, label: t.newFolderAndMove(trimmed), group: t.groups.create }]
      : []
    return [...list.filter(filter), ...create]
  }
  if (mode === "tag") {
    const name = trimmed.toLowerCase()
    return [
      ...(name !== "" && !tags.some((tag) => tag.name === name) ? [{ value: `tag:${name}`, label: t.addTag(name), group: t.groups.create }] : []),
      ...tags.map((tag) => ({ value: `tag:${tag.name}`, label: tag.name, group: t.groups.tags })).filter(filter)
    ]
  }
  const actions: Array<Option> = []
  if (looksLikeUrl(trimmed)) {
    if (existing !== null) actions.push({ value: `open:${existing.id}`, label: t.alreadySaved(itemTitle(existing)), group: t.groups.actions })
    actions.push({ value: `save:${trimmed}`, label: existing === null ? t.save(trimmed) : t.saveAgain, group: t.groups.actions })
  }
  actions.push({ value: `note:${looksLikeUrl(trimmed) ? "" : trimmed}`, label: trimmed !== "" && !looksLikeUrl(trimmed) ? t.newNoteTitled(trimmed) : t.newNote, group: t.groups.actions })
  if (trimmed !== "" && !looksLikeUrl(trimmed)) actions.push({ value: `search:${trimmed}`, label: t.searchFor(trimmed), group: t.groups.actions })
  const itemActions: Array<Option> = targets.length === 0 ? [] : [
    { value: "mode:move", label: t.moveTo(targets.length), group: t.groups.selection },
    { value: "mode:tag", label: t.tagWith(targets.length), group: t.groups.selection },
    { value: "pin:", label: t.pin(targets.length), group: t.groups.selection },
    { value: "later:", label: t.readLater(targets.length), group: t.groups.selection },
    { value: "archive:", label: t.archive(targets.length), group: t.groups.selection },
    { value: "trash:", label: t.trash(targets.length), group: t.groups.selection }
  ]
  const places: Array<Option> = [
    { value: "go:add", label: t.goTo(strings.library.add), group: t.groups.go },
    { value: "go:all", label: t.goTo(strings.library.everything), group: t.groups.go },
    { value: "go:pinned", label: t.goTo(strings.library.pinned), group: t.groups.go },
    { value: "go:later", label: t.goTo(strings.library.later), group: t.groups.go },
    { value: "go:folders", label: t.goTo(strings.library.folders), group: t.groups.go },
    { value: "go:tags", label: t.goTo(strings.library.tags), group: t.groups.go },
    { value: "go:archive", label: t.goTo(strings.library.archive), group: t.groups.go },
    { value: "go:trash", label: t.goTo(strings.library.trash), group: t.groups.go },
    { value: "go:activity", label: t.goTo(strings.library.activity), group: t.groups.go },
    { value: "go:settings", label: t.goTo(strings.library.settings), group: t.groups.go },
    ...folderOptions(folders).map(({ folder }) => ({ value: `folder:${folder.id}`, label: t.goTo(folder.name), group: t.groups.go }))
  ]
  const more: Array<Option> = [
    { value: "theme:light", label: t.theme("light"), group: t.groups.more },
    { value: "theme:dark", label: t.theme("dark"), group: t.groups.more },
    { value: "theme:system", label: t.theme("system"), group: t.groups.more },
    { value: "undo:", label: t.undo, group: t.groups.more }
  ]
  return [...actions, ...matches, ...itemActions.filter(filter), ...places.filter(filter), ...more.filter(filter)]
}
