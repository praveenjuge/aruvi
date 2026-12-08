import type { Folder } from "@aruvi/api/domain/Item"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Select } from "effect/ui/kit"
import { ApiClient } from "../services/ApiClient.ts"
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

/** The picker's value for "no folder", since the kit's Select reads an empty string as nothing picked. */
const none = "none"

const PickerMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  Picked: { value: Schema.String }
})

const PickerEvents = UiSchema.TaggedEnum({ Picked: { folderId: Schema.NullOr(Schema.String) } })

/**
 * Picks the folder something is filed in. It lists the folders itself and
 * leaves out smart ones; the caller keeps the value and stores what `Picked` asks for.
 */
export const FolderPicker = Html.component({
  name: "FolderPicker",
  props: Schema.Struct({ value: Schema.NullOr(Schema.String), label: Schema.String }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: PickerMessage,
  events: PickerEvents,
  queries: { folders: { query: ListFolders, args: () => ({}) } }
}).make({
  init: () => ({ open: false }),
  update: {
    RequestedOpen: ($) => $.evolve({ open: true }),
    RequestedClose: ($) => $.evolve({ open: false }),
    Picked: ($, { value }) => $.evolve({ open: false }).emit(PickerEvents.Picked({ folderId: value === none ? null : value }))
  },
  view: (h, model) => {
    const folders = AsyncResult.isSuccess(h.queries.folders) ? folderOptions(h.queries.folders.value, { filing: true }) : []
    const items = [
      { value: none, label: strings.item.noFolder, depth: 0 },
      ...folders.map(({ folder, depth }) => ({ value: folder.id, label: folder.name, depth }))
    ]
    // A folder that isn't listed yet, while the folders load, shows as no folder.
    const value = h.props.value !== null && items.some((item) => item.value === h.props.value) ? h.props.value : none
    return Select(h, {
      props: {
        open: model.open,
        value,
        items: items.map(({ value, label }) => ({ value, label })),
        alignItemWithTrigger: false,
        side: "bottom",
        align: "start"
      },
      onEmit: {
        RequestedOpen: () => PickerMessage.RequestedOpen(),
        RequestedClose: () => PickerMessage.RequestedClose(),
        Picked: ({ value }) => value === null || Array.isArray(value) ? undefined : PickerMessage.Picked({ value: String(value) }),
        Settled: () => undefined
      },
      view: (select) =>
        h.div.class("dialog-root").children(
          select.label(h.div.class("visually-hidden")).children(h.props.label),
          select.trigger(h.button.class("button", "small")).children(
            icon(h, "folder"),
            select.value(h.span.class("nav-label")),
            select.icon(h.span.class("muted")).children(icon(h, "chevronDown"))
          ),
          select.positioner(h.div.class("menu-positioner")).children(
            select.popup(h.div.class("menu")).children(
              items.map(({ value, label, depth }) =>
                select.item({ element: h.div.class("menu-item").style({ "--depth": String(depth) }), value }).children(
                  select.itemText(h.div.class("nav-label")).children(label),
                  select.itemIndicator({ element: h.span, value })?.children(icon(h, "check"))
                )
              )
            )
          )
        )
    })
  }
}).pipe(Component.provide(ListFolders.layer.pipe(Layer.provide(ApiClient.layer))))
