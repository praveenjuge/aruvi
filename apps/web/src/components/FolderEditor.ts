import type { Folder } from "@aruvi/api/domain/Item"
import { Schema } from "effect"
import { Command } from "effect/ui"
import type { Html } from "effect/ui/html"
import { CreateFolder, UpdateFolder } from "../services/Commands.ts"
import { strings } from "../strings.ts"
import { formDialog, textField } from "./Controls.ts"
import type { IconName } from "./Icons.ts"

const t = strings.library
const s = strings.sidebar

/** What the folder window is doing. `open` turns off first, so its words stay while it fades out. */
export const FolderEditing = Schema.Struct({
  open: Schema.Boolean,
  what: Schema.Union([
    Schema.TaggedStruct("New", { parentId: Schema.NullOr(Schema.String) }),
    Schema.TaggedStruct("Rename", { id: Schema.String }),
    Schema.TaggedStruct("Search", { id: Schema.String })
  ]),
  text: Schema.String
})
export type FolderEditing = typeof FolderEditing.Type

export const newFolder = (parentId: string | null): FolderEditing => ({ open: true, what: { _tag: "New", parentId }, text: "" })
export const notEditing: FolderEditing = { ...newFolder(null), open: false }

export type FolderAction = { readonly value: string; readonly label: string; readonly icon: IconName; readonly danger?: boolean }

export const folderActions = (folder: Folder): ReadonlyArray<FolderAction> => [
  { value: "rename", label: s.rename, icon: "pencil" },
  folder.query === null
    ? { value: "subfolder", label: s.newSubfolder, icon: "folderPlus" }
    : { value: "search", label: s.editSearch, icon: "search" },
  { value: "delete", label: s.deleteFolder, icon: "trash", danger: true }
]

/** The window a picked action opens, or nothing for one that acts at once. */
export const editingFor = (action: string, folder: { readonly id: string; readonly name: string; readonly query: string | null }): FolderEditing | undefined => {
  switch (action) {
    case "rename":
      return { open: true, what: { _tag: "Rename", id: folder.id }, text: folder.name }
    case "search":
      return { open: true, what: { _tag: "Search", id: folder.id }, text: folder.query ?? "" }
    case "subfolder":
      return newFolder(folder.id)
    default:
      return undefined
  }
}

export const saveFolder = <M>({ what, text }: FolderEditing, created: (id: string | null) => M) => {
  const typed = text.trim()
  switch (what._tag) {
    case "New":
      return CreateFolder.make({ name: typed, parentId: what.parentId }).pipe(Command.map(created))
    case "Rename":
      return UpdateFolder.make({ id: what.id, name: typed }).pipe(Command.asNoop)
    case "Search":
      return UpdateFolder.make({ id: what.id, query: typed }).pipe(Command.asNoop)
  }
}

export const folderDialog = <M>(h: Html.H<M>, editing: FolderEditing, on: {
  readonly text: (text: string) => M
  readonly submit: M
  readonly close: M
}) => {
  const { what } = editing
  const text = what._tag === "New"
    ? { title: what.parentId === null ? t.newFolder : s.newSubfolder, label: t.folderName, submit: s.create }
    : what._tag === "Rename"
    ? { title: s.renameFolder, label: t.folderName, submit: strings.save }
    : { title: s.editSearch, label: s.smartSearch, submit: strings.save }
  return formDialog(
    h,
    {
      key: "folder",
      open: editing.open,
      title: text.title,
      className: "small",
      submit: text.submit,
      disabled: editing.text.trim() === "",
      onSubmit: on.submit,
      onClose: on.close
    },
    textField(h, { key: "folder-text", label: text.label, hideLabel: true, placeholder: text.label, takeFocus: true, value: editing.text, onUpdate: on.text })
  )
}
