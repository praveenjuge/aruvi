import type { Folder } from "@aruvi/api/domain/Item"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Combobox } from "effect/ui/kit"
import { ApiClient } from "../services/ApiClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import { CreateFolder } from "../services/Commands.ts"
import { ListFolders } from "../services/Library.ts"
import { strings } from "../strings.ts"
import { icon } from "./Icons.ts"

/**
 * What a drag carries: items, as a JSON list of ids, or a folder's id. The
 * sidebar's folders take both.
 */
export const DragType = { items: "application/x-aruvi-items", folder: "application/x-aruvi-folder" } as const

export const encodeDraggedItems = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)))
export const decodeDraggedItems = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.String)))

/** Where something saved from a folder's page goes: that folder, or no folder when it's a smart one. */
export const filingFolder = (folderId: string | null, folders: ReadonlyArray<Folder>) =>
  folders.some((folder) => folder.id === folderId && folder.query !== null) ? null : folderId

/**
 * Folders in tree order with their depth, for indented pickers. Pickers that
 * file things pass `filing`, which leaves out smart folders: nothing goes in them.
 */
export const folderOptions = (folders: ReadonlyArray<Folder>, options: { readonly filing?: boolean } = {}) => {
  const shown = options.filing === true ? folders.filter((folder) => folder.query === null) : folders
  const children = Map.groupBy(shown, (folder) => folder.parentId ?? "")
  const out: Array<{ folder: Folder; depth: number }> = []
  const walk = (parent: string, depth: number) => {
    for (const folder of children.get(parent) ?? []) {
      out.push({ folder, depth })
      walk(folder.id, depth + 1)
    }
  }
  walk("", 0)
  return out
}

/** The picker's value for "no folder", since the kit reads an empty string as nothing picked. */
const none = "none"
/** The value of the option that makes a folder with the name typed. */
const make = "make"

const PickerMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  UpdatedText: { text: Schema.String },
  Picked: { value: Schema.String },
  MadeFolder: { id: Schema.NullOr(Schema.String) }
})

const PickerEvents = UiSchema.TaggedEnum({ Picked: { folderId: Schema.NullOr(Schema.String) } })

/**
 * Picks the folder something is filed in, or makes one with the name typed.
 * It lists the folders itself and leaves out smart ones; the caller keeps the
 * value and stores what `Picked` asks for.
 */
export const FolderPicker = Html.component({
  name: "FolderPicker",
  props: Schema.Struct({
    value: Schema.NullOr(Schema.String),
    label: Schema.String,
    /** What the button says without a folder. */
    empty: Schema.optional(Schema.String)
  }),
  model: Schema.Struct({ open: Schema.Boolean, text: Schema.String }),
  message: PickerMessage,
  events: PickerEvents,
  queries: { folders: { query: ListFolders, args: () => ({}) } }
}).make({
  init: () => ({ open: false, text: "" }),
  update: {
    RequestedOpen: ($) => $.evolve({ open: true, text: "" }),
    RequestedClose: ($) => $.evolve({ open: false }),
    UpdatedText: ($, { text }) => $.evolve({ text }),
    Picked: ($, { value }) =>
      value === make
        ? $.evolve({ open: false }).run(
          CreateFolder.make({ name: $.model.text.trim(), parentId: null }).pipe(Command.map((id) => PickerMessage.MadeFolder({ id })))
        )
        : $.evolve({ open: false }).emit(PickerEvents.Picked({ folderId: value === none ? null : value })),
    MadeFolder: ($, { id }) => id === null ? $.model : $.emit(PickerEvents.Picked({ folderId: id }))
  },
  view: (h, model) => {
    const folders = AsyncResult.isSuccess(h.queries.folders) ? folderOptions(h.queries.folders.value, { filing: true }) : []
    const all = [
      { value: none, label: strings.item.noFolder, depth: 0 },
      ...folders.map(({ folder, depth }) => ({ value: folder.id, label: folder.name, depth }))
    ]
    // A folder that isn't listed yet, while the folders load, shows as no folder.
    const value = h.props.value !== null && all.some((item) => item.value === h.props.value) ? h.props.value : none
    const typed = model.text.trim()
    const needle = typed.toLowerCase()
    const found = needle === "" ? all : all.filter((item) => item.label.toLowerCase().includes(needle))
    const items = needle === "" || folders.some(({ folder }) => folder.name.toLowerCase() === needle)
      ? found
      : [...found, { value: make, label: strings.item.make(typed), depth: 0 }]
    const depths = new Map(items.map((item) => [item.value, needle === "" ? item.depth : 0]))
    const options = items.map(({ value, label }) => ({ value, label }))
    return Combobox(h, {
      props: {
        open: model.open,
        value,
        inputValue: model.text,
        inputInPopup: true,
        autoHighlight: true,
        items: options,
        filteredItems: options,
        placeholder: strings.item.findFolder,
        align: "start"
      },
      onEmit: {
        RequestedOpen: () => PickerMessage.RequestedOpen(),
        RequestedClose: () => PickerMessage.RequestedClose(),
        Picked: ({ value }) => typeof value === "string" ? PickerMessage.Picked({ value }) : undefined,
        RequestedInputValue: ({ inputValue, reason }) => reason === "item-press" ? undefined : PickerMessage.UpdatedText({ text: inputValue }),
        Highlighted: () => undefined,
        Settled: () => undefined
      },
      view: (picker) =>
        h.div.class("dialog-root").children(
          picker.label(h.div.class("visually-hidden")).children(h.props.label),
          picker.trigger(h.button.class("button", "small", "folder-trigger", value === none && "is-none")).children(
            icon(h, "folder"),
            h.span.class("nav-label").children(value === none ? h.props.empty ?? strings.item.noFolder : all.find((item) => item.value === value)?.label ?? ""),
            picker.icon(h.span.class("muted")).children(icon(h, "chevronDown"))
          ),
          picker.positioner(h.div.class("menu-positioner")).children(
            picker.popup(h.div.class("menu", "picker")).children(
              h.div.class("picker-search").children(
                icon(h, "search"),
                picker.input(h.input.attr("aria-label", strings.item.findFolder))
              ),
              picker.list(h.div.class("picker-list")).children(
                picker.items.map(({ value, label }) =>
                  picker.item({ element: h.div.class("menu-item").style({ "--depth": String(depths.get(value) ?? 0) }), value }).children(
                    icon(h, value === make ? "folderPlus" : "folder"),
                    h.div.class("nav-label").children(label),
                    picker.itemIndicator({ element: h.span.class("menu-check"), value })?.children(icon(h, "check"))
                  )
                )
              )
            )
          )
        )
    })
  }
}).pipe(Component.provide(Layer.mergeAll(ListFolders.layer, CreateFolder.layer).pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))))
