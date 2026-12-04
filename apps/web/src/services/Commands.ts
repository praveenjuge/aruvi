import { BulkPayload, UpdateItemPayload } from "@aruvi/core/api/LibraryApi"
import { UserSettingsPatch } from "@aruvi/core/domain/UserSettings"
import { Effect, Layer, Schema } from "effect"
import { Reactivity } from "effect/reactivity"
import { Command } from "effect/ui"
import { ApiClient, Keys } from "./ApiClient.ts"
import { strings } from "../strings.ts"
import { ChangeLog } from "./ChangeLog.ts"

const ItemPatch = UpdateItemPayload.mapFields(({ reason: _, ...fields }) => fields)
const Bulk = BulkPayload.mapFields(({ reason: _, ids: __, ...fields }) => fields)
const Ids = Schema.Array(Schema.String)

const itemKeys = [Keys.items, Keys.tags, Keys.folders]

/**
 * Every change to the library goes through `ChangeLog`, which shows a toast
 * with Undo, refreshes the views it touched and reports failures. Each
 * Command succeeds with whether the change went through.
 */
export class SaveLink extends Command.Service<SaveLink>()("aruvi/SaveLink", {
  args: { url: Schema.String, folderId: Schema.NullOr(Schema.String) },
  success: Schema.NullOr(Schema.String)
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ url, folderId }) =>
      changes.run(api.items.saveLink({ payload: { url, folderId } }), { keys: itemKeys, change: (r) => r.change }).pipe(
        Effect.map((result) => result?.item.id ?? null)
      )
  }))
}

export class SaveNote extends Command.Service<SaveNote>()("aruvi/SaveNote", {
  args: { title: Schema.String, note: Schema.String, folderId: Schema.NullOr(Schema.String) },
  success: Schema.NullOr(Schema.String)
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return (payload) =>
      changes.run(api.items.saveNote({ payload }), { keys: itemKeys, change: (r) => r.change }).pipe(
        Effect.map((result) => result?.item.id ?? null)
      )
  }))
}

export class UpdateItem extends Command.Service<UpdateItem>()("aruvi/UpdateItem", {
  args: { id: Schema.String, patch: ItemPatch, quiet: Schema.Boolean },
  success: Schema.Boolean
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ id, patch, quiet }) =>
      changes.run(api.items.update({ params: { id }, payload: patch }), { keys: itemKeys, change: (r) => r.change, quiet }).pipe(
        Effect.map((result) => result !== undefined)
      )
  }))
}

export class UpdateItems extends Command.Service<UpdateItems>()("aruvi/UpdateItems", {
  args: { ids: Ids, patch: Bulk },
  success: Schema.Boolean
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ ids, patch }) =>
      changes.run(api.items.bulk({ payload: { ids, ...patch } }), { keys: itemKeys, change: (r) => r }).pipe(
        Effect.map((result) => result !== undefined)
      )
  }))
}

export class TrashItems extends Command.Service<TrashItems>()("aruvi/TrashItems", {
  args: { ids: Ids },
  success: Schema.Boolean
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ ids }) =>
      changes.run(api.items.trash({ payload: { ids } }), { keys: itemKeys, change: (r) => r }).pipe(Effect.map((r) => r !== undefined))
  }))
}

export class RestoreItems extends Command.Service<RestoreItems>()("aruvi/RestoreItems", {
  args: { ids: Ids },
  success: Schema.Boolean
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ ids }) =>
      changes.run(api.items.restore({ payload: { ids } }), { keys: itemKeys, change: (r) => r }).pipe(Effect.map((r) => r !== undefined))
  }))
}

export class DeleteForever extends Command.Service<DeleteForever>()("aruvi/DeleteForever", {
  args: { ids: Ids },
  success: Schema.Boolean
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ ids }) =>
      changes.run(api.items.deleteForever({ payload: { ids } }), { keys: itemKeys, change: (r) => r }).pipe(Effect.map((r) => r !== undefined))
  }))
}

export class EmptyTrash extends Command.Service<EmptyTrash>()("aruvi/EmptyTrash", {
  success: Schema.Boolean
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return () => changes.run(api.items.emptyTrash(), { keys: itemKeys, change: (r) => r }).pipe(Effect.map((r) => r !== undefined))
  }))
}

export class CreateFolder extends Command.Service<CreateFolder>()("aruvi/CreateFolder", {
  args: { name: Schema.String, parentId: Schema.NullOr(Schema.String) },
  success: Schema.NullOr(Schema.String)
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return (payload) =>
      changes.run(api.folders.create({ payload }), { keys: [Keys.folders], change: (r) => r.change }).pipe(
        Effect.map((result) => result?.folder.id ?? null)
      )
  }))
}

export class UpdateFolder extends Command.Service<UpdateFolder>()("aruvi/UpdateFolder", {
  args: { id: Schema.String, name: Schema.optional(Schema.String), parentId: Schema.optional(Schema.NullOr(Schema.String)) },
  success: Schema.Boolean
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ id, ...payload }) =>
      changes.run(api.folders.update({ params: { id }, payload }), { keys: [Keys.folders], change: (r) => r.change }).pipe(
        Effect.map((r) => r !== undefined)
      )
  }))
}

export class DeleteFolder extends Command.Service<DeleteFolder>()("aruvi/DeleteFolder", {
  args: { id: Schema.String },
  success: Schema.Boolean
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ id }) =>
      changes.run(api.folders.delete({ params: { id } }), { keys: [Keys.folders, Keys.items], change: (r) => r }).pipe(
        Effect.map((r) => r !== undefined)
      )
  }))
}

export class PromoteTag extends Command.Service<PromoteTag>()("aruvi/PromoteTag", {
  args: { name: Schema.String },
  success: Schema.Boolean
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ name }) =>
      changes.run(api.tags.promote({ payload: { name } }), { keys: itemKeys, change: (r) => r }).pipe(Effect.map((r) => r !== undefined))
  }))
}

export class UndoChange extends Command.Service<UndoChange>()("aruvi/UndoChange", {
  args: { activityId: Schema.String }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const changes = yield* ChangeLog
    return ({ activityId }) => changes.undo(activityId)
  }))
}

export class UndoLast extends Command.Service<UndoLast>()("aruvi/UndoLast", {}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const changes = yield* ChangeLog
    return () => changes.undoLast
  }))
}

export class UploadFailed extends Schema.TaggedError<UploadFailed>()("BadRequest", { message: Schema.String }) {}

/** Uploads images and PDFs one after another, each as its own change. */
export class UploadFiles extends Command.Service<UploadFiles>()("aruvi/UploadFiles", {
  args: { files: Schema.Array(Schema.instanceOf(File)), folderId: Schema.NullOr(Schema.String) },
  success: Schema.Finite
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const changes = yield* ChangeLog
    const upload = (file: File, folderId: string | null) =>
      Effect.tryPromise({
        try: async () => {
          const form = new FormData()
          form.append("file", file, file.name)
          if (folderId !== null) form.append("folderId", folderId)
          const response = await fetch("/api/v1/items/files", { method: "POST", body: form, credentials: "same-origin" })
          const body = await response.json().catch(() => ({})) as { message?: string; change?: { activityId: string | null; summary: string } }
          if (!response.ok) throw new UploadFailed({ message: body.message ?? strings.upload.failed(file.name) })
          return body.change!
        },
        catch: (error) => error instanceof UploadFailed ? error : new UploadFailed({ message: strings.upload.failed(file.name) })
      })
    return ({ files, folderId }) =>
      Effect.forEach(files, (file) => changes.run(upload(file, folderId), { keys: itemKeys, change: (change) => change }), { concurrency: 1 }).pipe(
        Effect.map((results) => results.filter((r) => r !== undefined).length)
      )
  }))
}

/** Applies a theme to the page at once and remembers it for the next load. */
export const applyTheme = (theme: "system" | "light" | "dark") => {
  const root = globalThis.document?.documentElement
  if (root === undefined) return
  if (theme === "system") delete root.dataset["theme"]
  else root.dataset["theme"] = theme
  try {
    if (theme === "system") localStorage.removeItem("aruvi-theme")
    else localStorage.setItem("aruvi-theme", theme)
  } catch {
    // Storage can be blocked; the server copy still applies on the next load.
  }
}

export class UpdateSettings extends Command.Service<UpdateSettings>()("aruvi/UpdateSettings", {
  args: { patch: UserSettingsPatch }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    return ({ patch }) =>
      Effect.sync(() => patch.theme !== undefined && applyTheme(patch.theme)).pipe(
        Effect.andThen(api.me.updateSettings({ payload: patch })),
        Effect.andThen(reactivity.invalidate([Keys.settings])),
        Effect.ignore
      )
  }))
}

/** Every shared Command, for components that use several. */
export const CommandsLive = Layer.mergeAll(
  SaveLink.layer,
  SaveNote.layer,
  UpdateItem.layer,
  UpdateItems.layer,
  TrashItems.layer,
  RestoreItems.layer,
  DeleteForever.layer,
  EmptyTrash.layer,
  CreateFolder.layer,
  UpdateFolder.layer,
  DeleteFolder.layer,
  PromoteTag.layer,
  UndoChange.layer,
  UndoLast.layer,
  UpdateSettings.layer,
  UploadFiles.layer
)
