import { BadRequest } from "@aruvi/api/Errors"
import { BulkPayload, UpdateItemPayload } from "@aruvi/api/LibraryApi"
import { UserSettingsPatch } from "@aruvi/api/domain/UserSettings"
import { Effect, Schema } from "effect"
import { Reactivity } from "effect/reactivity"
import { Command } from "effect/ui"
import { ApiClient, Keys } from "./ApiClient.ts"
import { strings } from "../strings.ts"
import { ChangeLog } from "./ChangeLog.ts"

const ItemPatch = UpdateItemPayload.mapFields(({ reason: _, ...fields }) => fields)
const Bulk = BulkPayload.mapFields(({ reason: _, ids: __, ...fields }) => fields)
const Ids = Schema.Array(Schema.String)

const itemKeys = [Keys.items, Keys.tags, Keys.folders]
const Tags = Schema.optional(Schema.Array(Schema.String))

/**
 * Every change to the library goes through `ChangeLog`, which shows a toast
 * with Undo, refreshes the views it touched and reports failures. Each
 * Command succeeds with whether the change went through.
 */
export class SaveLink extends Command.Service<SaveLink>()("aruvi/SaveLink", {
  args: { url: Schema.String, folderId: Schema.NullOr(Schema.String), tags: Tags },
  success: Schema.NullOr(Schema.String)
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return (payload) =>
      changes.run(api.items.saveLink({ payload }), { keys: itemKeys, change: (r) => r.change }).pipe(
        Effect.map((result) => result?.item.id ?? null)
      )
  }))
}

export class SaveNote extends Command.Service<SaveNote>()("aruvi/SaveNote", {
  args: { title: Schema.String, note: Schema.String, folderId: Schema.NullOr(Schema.String), tags: Tags },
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

/** Highlights a passage. Gives the new highlight's id, or `null` when it failed. */
export class AddHighlight extends Command.Service<AddHighlight>()("aruvi/AddHighlight", {
  args: { itemId: Schema.String, quote: Schema.String, prefix: Schema.String },
  success: Schema.NullOr(Schema.String)
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ itemId, quote, prefix }) =>
      changes.run(api.highlights.create({ payload: { itemId, quote, prefix } }), { keys: [Keys.items], change: (r) => r.change }).pipe(
        Effect.map((result) => result?.highlight.id ?? null)
      )
  }))
}

export class UpdateHighlight extends Command.Service<UpdateHighlight>()("aruvi/UpdateHighlight", {
  args: { id: Schema.String, note: Schema.String },
  success: Schema.Boolean
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ id, note }) =>
      changes.run(api.highlights.update({ params: { id }, payload: { note } }), { keys: [Keys.items], change: (r) => r.change }).pipe(
        Effect.map((result) => result !== undefined)
      )
  }))
}

export class DeleteHighlight extends Command.Service<DeleteHighlight>()("aruvi/DeleteHighlight", { args: { id: Schema.String } }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ id }) =>
      changes.run(api.highlights.delete({ params: { id }, query: {} }), { keys: [Keys.items], change: (r) => r }).pipe(Effect.asVoid)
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

/** Fetches links again. The toast says so; the item shows its new text once the fetch lands. */
export class RefetchItems extends Command.Service<RefetchItems>()("aruvi/RefetchItems", {
  /** `wayback` reads the Wayback Machine's copy instead of the page. */
  args: { ids: Ids, from: Schema.optional(Schema.Literals(["page", "wayback"])) },
  success: Schema.Boolean
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ ids, from }) =>
      changes.run(api.items.refetch({ payload: { ids, ...(from === undefined ? {} : { from }) } }), { keys: itemKeys, change: (r) => r }).pipe(Effect.map((r) => r !== undefined))
  }))
}

/** Uploads an image as a link's cover, with the usual toast and Undo. */
export class UploadCover extends Command.Service<UploadCover>()("aruvi/UploadCover", {
  args: { id: Schema.String, file: Schema.instanceOf(File) },
  success: Schema.Boolean
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ id, file }) => {
      const form = new FormData()
      form.append("file", file, file.name)
      return changes.run(api.items.cover({ params: { id }, payload: form }), { keys: itemKeys, change: (r) => r.change }).pipe(
        Effect.map((r) => r !== undefined)
      )
    }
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
  /** With a `query`, it's a smart folder. */
  args: { name: Schema.String, parentId: Schema.NullOr(Schema.String), query: Schema.optionalKey(Schema.String) },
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
  args: {
    id: Schema.String,
    name: Schema.optional(Schema.String),
    parentId: Schema.optionalKey(Schema.NullOr(Schema.String)),
    query: Schema.optionalKey(Schema.String)
  },
  success: Schema.Boolean
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ id, ...payload }) =>
      changes.run(api.folders.update({ params: { id }, payload }), { keys: [Keys.folders, Keys.items], change: (r) => r.change }).pipe(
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
      changes.run(api.folders.delete({ params: { id }, query: {} }), { keys: [Keys.folders, Keys.items], change: (r) => r }).pipe(
        Effect.map((r) => r !== undefined)
      )
  }))
}

/** Merges tags into one, or renames one when there's a single tag. */
export class MergeTags extends Command.Service<MergeTags>()("aruvi/MergeTags", {
  args: { tags: Ids, into: Schema.String },
  success: Schema.Boolean
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return (payload) =>
      changes.run(api.tags.merge({ payload }), { keys: itemKeys, change: (r) => r }).pipe(Effect.map((r) => r !== undefined))
  }))
}

export class DeleteTags extends Command.Service<DeleteTags>()("aruvi/DeleteTags", {
  args: { names: Ids },
  success: Schema.Boolean
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return (payload) =>
      changes.run(api.tags.deleteMany({ payload }), { keys: itemKeys, change: (r) => r }).pipe(Effect.map((r) => r !== undefined))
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

export class RedoChange extends Command.Service<RedoChange>()("aruvi/RedoChange", {
  args: { activityId: Schema.String }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const changes = yield* ChangeLog
    return ({ activityId }) => changes.redo(activityId)
  }))
}

export class UndoLast extends Command.Service<UndoLast>()("aruvi/UndoLast", {}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const changes = yield* ChangeLog
    return () => changes.undoLast
  }))
}

/**
 * Uploads images and PDFs one after another, each as its own change, and
 * succeeds with the ids of the items it saved.
 */
export class UploadFiles extends Command.Service<UploadFiles>()("aruvi/UploadFiles", {
  args: { files: Schema.Array(Schema.instanceOf(File)), folderId: Schema.NullOr(Schema.String), tags: Tags },
  success: Ids
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    const upload = (file: File, folderId: string | null, tags: ReadonlyArray<string>) => {
      const form = new FormData()
      form.append("file", file, file.name)
      if (folderId !== null) form.append("folderId", folderId)
      if (tags.length > 0) form.append("tags", tags.join(","))
      // The server's own message explains a refused file; anything else gets a plain one.
      return api.items.upload({ payload: form }).pipe(
        Effect.mapError((error) =>
          error._tag === "BadRequest" || error._tag === "NotFound" ? error : new BadRequest({ message: strings.upload.failed(file.name) })
        )
      )
    }
    return ({ files, folderId, tags = [] }) =>
      Effect.forEach(files, (file) => changes.run(upload(file, folderId, tags), { keys: itemKeys, change: (result) => result.change }), { concurrency: 1 }).pipe(
        Effect.map((results) => results.flatMap((result) => result === undefined ? [] : [result.item.id]))
      )
  }))
}

/** Imports a bookmarks file or CSV as one change, with the usual toast and Undo. */
export class ImportFile extends Command.Service<ImportFile>()("aruvi/ImportFile", {
  args: { file: Schema.instanceOf(File) },
  success: Schema.Boolean
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ file }) => {
      const form = new FormData()
      form.append("file", file, file.name)
      return changes.run(api.items.import({ payload: form }), { keys: itemKeys, change: (result) => result.change }).pipe(
        Effect.map((result) => result !== undefined)
      )
    }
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

/** Shows an error in a toast, such as a file that was refused. */
export class Notify extends Command.Service<Notify>()("aruvi/Notify", { args: { message: Schema.String } }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const changes = yield* ChangeLog
    return ({ message }) => changes.notify(message, "error")
  }))
}

/** Copies text to the clipboard and says so in a toast. */
export class CopyText extends Command.Service<CopyText>()("aruvi/CopyText", {
  args: { text: Schema.String, done: Schema.String }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const changes = yield* ChangeLog
    return ({ text, done }) =>
      Effect.tryPromise(() => navigator.clipboard.writeText(text)).pipe(
        Effect.andThen(changes.notify(done)),
        Effect.catch(() => changes.notify(strings.errors.copy, "error"))
      )
  }))
}
