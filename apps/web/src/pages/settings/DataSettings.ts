import type { StorageUsage } from "@aruvi/api/domain/Storage"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html, HtmlFiles } from "effect/ui/html"
import { settingSwitch } from "../../components/Controls.ts"
import { icon } from "../../components/Icons.ts"
import { RowMenu } from "../../components/RowMenu.ts"
import { sizeText } from "../../components/Size.ts"
import { AppRoute } from "../../routes.ts"
import { serverAddress } from "../../services/Address.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { CopyText, ImportFile, UpdateSettings } from "../../services/Commands.ts"
import { GetSettings, GetStorage } from "../../services/Library.ts"
import { strings } from "../../strings.ts"
import { loaded, settingRow, settingsPage, settingsSection } from "./Parts.ts"

const t = strings.settings

const DataMessage = UiSchema.TaggedEnum({
  ToggledSnapshots: { on: Schema.Boolean },
  ClickedImport: {},
  ChoseImportFile: { files: Schema.Array(Schema.instanceOf(File)) },
  ClickedCopyAddress: {}
})
type H = Html.H<typeof DataMessage.Type>

const eReaderAddress = () => `${serverAddress()}/opds`

const download = (value: string, label: string, path: string) => ({ value, label, icon: "download" as const, download: `/api/v1/export/${path}` })
const formats = [
  {
    label: t.exportAll,
    items: [download("markdown", t.exportMarkdown, "markdown"), download("bookmarks", t.exportBookmarks, "bookmarks")]
  },
  {
    label: t.exportOther,
    items: [
      download("logseq", "Logseq", "markdown?style=logseq"),
      download("csv", "CSV", "csv"),
      download("epub", t.exportEpub, "epub")
    ]
  }
]

export const DataSettings = Html.component({
  name: "DataSettings",
  model: Schema.Null,
  message: DataMessage,
  queries: {
    storage: { query: GetStorage, args: () => ({}) },
    settings: { query: GetSettings, args: () => ({}) }
  }
}).make({
  init: () => null,
  update: {
    ToggledSnapshots: ($, { on }) => $.run(UpdateSettings.make({ patch: { snapshots: on } })),
    ClickedImport: ($) =>
      $.run(HtmlFiles.pick(({ files }) => DataMessage.ChoseImportFile({ files }), { accept: [".html", ".htm", ".csv", ".json", ".txt"] })),
    ChoseImportFile: ($, { files: [file] }) => file === undefined ? $.model : $.run(ImportFile.make({ file }).pipe(Command.asNoop)),
    ClickedCopyAddress: ($) => $.run(CopyText.make({ text: eReaderAddress(), done: t.copied }))
  },
  view: (h) => {
    const importing = h.isRunning(ImportFile)
    return settingsPage(
      h,
      "data",
      null,
      settingsSection(
        h,
        { id: "storage-title", title: t.storage },
        loaded(h, h.queries.storage, (storage) =>
          h.div.class("settings-card").children(
            storageView(h, storage),
            storage.trash.count > 0 && settingRow(
              h,
              { title: t.trash, hint: t.trashHolds(storage.trash.count, sizeText(storage.trash.bytes)) },
              h.a.class("button").attr("href", AppRoute.Trash.href()).children(t.openTrash)
            ),
            AsyncResult.isSuccess(h.queries.settings) && settingSwitch(h, {
              label: t.snapshotsTitle,
              hint: t.snapshotsHint,
              checked: h.queries.settings.value.snapshots,
              onToggle: (on) => DataMessage.ToggledSnapshots({ on })
            })
          ))
      ),
      settingsSection(
        h,
        { id: "move-title", title: t.move },
        h.div.class("settings-card").children(
          settingRow(
            h,
            { title: t.importTitle, hint: t.importHint, wide: true },
            h.button.class("button").attrs({ type: "button", "aria-busy": `${importing}` }).disabled(importing)
              .on("click", DataMessage.ClickedImport()).children(icon(h, importing ? "loader" : "upload"), importing ? t.importing : t.importPick)
          ),
          settingRow(
            h,
            { title: t.exportTitle, hint: t.exportHint, wide: true },
            RowMenu(h, { key: "export", props: { label: t.exportTitle, text: t.exportTitle, icon: "download", groups: formats } })
          ),
          settingRow(
            h,
            { title: t.ereader, hint: [t.ereaderHint, h.code.class("setting-address").children(eReaderAddress())], wide: true },
            h.button.class("button").attr("type", "button").on("click", DataMessage.ClickedCopyAddress()).children(icon(h, "copy"), t.copyAddress)
          )
        )
      )
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(GetStorage.layer, GetSettings.layer, UpdateSettings.layer, ImportFile.layer, CopyText.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)

const storageView = (h: H, { files, snapshots, text, items, searchIndex, total, room }: StorageUsage) => {
  const parts = [
    { key: "files", label: t.storageFiles, bytes: files.bytes },
    { key: "snapshots", label: t.storageSnapshots, bytes: snapshots.bytes },
    { key: "text", label: t.storageText, bytes: text.bytes },
    { key: "items", label: t.storageItems, bytes: items.bytes + searchIndex }
  ]
  const free = room.limit === null ? 0 : Math.max(0, room.limit - room.used)
  const segment = (key: string, bytes: number) => h.span.key(key).class("storage-segment", `storage-${key}`).style({ flexGrow: `${bytes}` })
  return h.div.class("setting-block", "storage").children(
    h.p.class("storage-total").children(
      h.strong(sizeText(total)),
      h.span.class("setting-hint").children(room.limit === null ? t.storageUsed : t.storageRoom(sizeText(room.used), sizeText(room.limit)))
    ),
    h.div.class("storage-bar").attr("aria-hidden", "true").children(
      parts.filter(({ bytes }) => bytes > 0).map(({ key, bytes }) => segment(key, bytes)),
      free > 0 && segment("free", free)
    ),
    h.dl.class("storage-list").children(
      parts.map(({ key, label, bytes }) =>
        h.div.key(key).class("storage-row").children(h.dt(h.span.class("storage-dot", `storage-${key}`), label), h.dd(sizeText(bytes)))
      )
    ),
    room.limit !== null && room.used >= room.limit && h.p.class("notice", "error").attr("role", "status").children(t.storageFull)
  )
}
