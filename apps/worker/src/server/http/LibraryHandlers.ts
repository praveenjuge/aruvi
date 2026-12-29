import { Api } from "@aruvi/api/Api"
import { CurrentUser } from "@aruvi/api/Authorization"
import { buildContextPack } from "@aruvi/core/agents/ContextPack"
import { Files } from "@aruvi/core/files/Files"
import { Importer } from "@aruvi/core/import/Import"
import type { Caller } from "@aruvi/core/library/Changes"
import { suggestFolders } from "@aruvi/core/ai/FolderSuggestions"
import { Library } from "@aruvi/core/library/Library"
import { Rules } from "@aruvi/core/rules/Rules"
import { Feeds } from "@aruvi/core/feeds/Feeds"
import { Effect, Layer, Stream } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { readUpload } from "./Uploads.ts"

/** The library's owner and who is acting for them, with the reason an agent gave. */
const caller = (reason?: string) =>
  Effect.map(CurrentUser, ({ user, actor }): Caller => ({ userId: user.id, actor, reason }))

const userId = Effect.map(CurrentUser, ({ user }) => user.id)

const ItemsHandlers = HttpApiBuilder.group(Api, "items", Effect.fn(function*(handlers) {
  const library = yield* Library
  const files = yield* Files
  const importer = yield* Importer
  /** Puts an upload's file in storage as it comes in. */
  const receive = Effect.fnUntraced(function*(parts: Parameters<typeof readUpload>[0]) {
    const id = yield* userId
    return yield* readUpload(parts, (file) => files.add(id, file).pipe(Effect.catchTag("StorageError", Effect.die)), files.discard)
  })
  return handlers
    .handle("search", ({ query: { q, folder, ...rest } }) =>
      Effect.flatMap(userId, (id) => library.search(id, { ...rest, query: q ?? "", folderId: folder })))
    .handle("ids", ({ query: { q, folder, ...rest } }) =>
      Effect.flatMap(userId, (id) => library.searchIds(id, { ...rest, query: q ?? "", folderId: folder })).pipe(Effect.map((ids) => ({ ids }))))
    .handle("shuffle", ({ query }) => Effect.flatMap(userId, (id) => library.shuffle(id, query.limit)))
    .handle("keep", ({ payload }) => Effect.flatMap(userId, (id) => library.keepItems(id, payload.ids)))
    .handle("saveLink", ({ payload: { reason, ...input } }) => Effect.flatMap(caller(reason), (c) => library.saveLink(c, input)))
    .handle("findLink", ({ query }) => Effect.flatMap(userId, (id) => library.findLink(id, query.url)).pipe(Effect.map((item) => ({ item }))))
    .handle("saveNote", ({ payload: { reason, ...input } }) => Effect.flatMap(caller(reason), (c) => library.saveNote(c, input)))
    .handle("upload", ({ payload }) =>
      Effect.gen(function*() {
        const { file, name, fields: { reason, title, note, tags, folderId } } = yield* receive(payload)
        return yield* files.save(yield* caller(reason), {
          file,
          name,
          title,
          note,
          folderId: folderId === undefined || folderId === "" ? null : folderId,
          tags: tags?.split(",") ?? []
        })
      }))
    .handle("import", ({ payload }) =>
      Effect.gen(function*() {
        const { file, fields } = yield* readUpload(payload, (file) => Stream.mkString(Stream.decodeText(file)))
        return yield* importer.importFile(yield* caller(fields["reason"]), file)
      }))
    .handle("contextPack", ({ query }) =>
      Effect.flatMap(userId, (id) =>
        buildContextPack(library, id, { query: query.q ?? "", folderId: query.folder ?? null, maxTokens: query.maxTokens ?? 8000 })))
    .handle("get", ({ params }) => Effect.flatMap(userId, (id) => library.getItem(id, params.id)))
    .handle("related", ({ params, query }) => Effect.flatMap(userId, (id) => library.related(id, params.id, query.limit)))
    .handle("update", ({ params, payload: { reason, ...patch } }) =>
      Effect.flatMap(caller(reason), (c) => library.updateItem(c, params.id, patch)))
    .handle("refetch", ({ payload }) => Effect.flatMap(caller(payload.reason), (c) => library.refetchItems(c, payload.ids, payload.from)))
    .handle("cover", ({ params, payload }) =>
      Effect.gen(function*() {
        const { file, name, fields } = yield* receive(payload)
        return yield* files.setCover(yield* caller(fields["reason"]), params.id, file, name)
      }))
    .handle("bulk", ({ payload: { reason, ids, ...patch } }) => Effect.flatMap(caller(reason), (c) => library.updateItems(c, ids, patch)))
    .handle("trash", ({ payload }) => Effect.flatMap(caller(payload.reason), (c) => library.trashItems(c, payload.ids)))
    .handle("restore", ({ payload }) => Effect.flatMap(caller(payload.reason), (c) => library.restoreItems(c, payload.ids)))
    .handle("deleteForever", ({ payload }) => Effect.flatMap(caller(payload.reason), (c) => library.deleteForever(c, payload.ids)))
    .handle("emptyTrash", () => Effect.flatMap(caller(), library.emptyTrash))
}))

const FoldersHandlers = HttpApiBuilder.group(Api, "folders", Effect.fn(function*(handlers) {
  const library = yield* Library
  return handlers
    .handle("list", () => Effect.flatMap(userId, library.listFolders))
    .handle("create", ({ payload: { reason, ...input } }) => Effect.flatMap(caller(reason), (c) => library.createFolder(c, input)))
    .handle("update", ({ params, payload: { reason, ...input } }) =>
      Effect.flatMap(caller(reason), (c) => library.updateFolder(c, params.id, input)))
    .handle("delete", ({ params, query }) => Effect.flatMap(caller(query.reason), (c) => library.deleteFolder(c, params.id)))
    .handle("suggest", () =>
      Effect.flatMap(userId, (id) => Effect.map(suggestFolders(library, id), (suggestions) => ({ suggestions }))))
}))

const TagsHandlers = HttpApiBuilder.group(Api, "tags", Effect.fn(function*(handlers) {
  const library = yield* Library
  return handlers
    .handle("list", () => Effect.flatMap(userId, library.listTags))
    .handle("promote", ({ payload }) => Effect.flatMap(caller(), (c) => library.promoteTag(c, payload.name)))
    .handle("rename", ({ payload }) => Effect.flatMap(caller(payload.reason), (c) => library.renameTag(c, payload.from, payload.to)))
    .handle("delete", ({ payload }) => Effect.flatMap(caller(payload.reason), (c) => library.deleteTag(c, payload.name)))
    .handle("cleanup", () => Effect.flatMap(userId, library.tagCleanup))
    .handle("merge", ({ payload }) => Effect.flatMap(caller(payload.reason), (c) => library.mergeTags(c, payload.tags, payload.into)))
    .handle("deleteMany", ({ payload }) => Effect.flatMap(caller(payload.reason), (c) => library.deleteTags(c, payload.names)))
}))

const ActivityHandlers = HttpApiBuilder.group(Api, "activity", Effect.fn(function*(handlers) {
  const library = yield* Library
  return handlers
    .handle("list", ({ query }) => Effect.flatMap(userId, (id) => library.listActivity(id, query)))
    .handle("undo", ({ params, query }) => Effect.flatMap(caller(query.reason), (c) => library.undo(c, params.id)))
    .handle("redo", ({ params, query }) => Effect.flatMap(caller(query.reason), (c) => library.redo(c, params.id)))
}))

const HighlightsHandlers = HttpApiBuilder.group(Api, "highlights", Effect.fn(function*(handlers) {
  const library = yield* Library
  return handlers
    .handle("list", ({ query: { item, order, ...rest } }) =>
      Effect.flatMap(userId, (id) => library.listHighlights(id, { ...rest, itemId: item, random: order === "random" })))
    .handle("create", ({ payload: { reason, itemId, ...input } }) => Effect.flatMap(caller(reason), (c) => library.addHighlight(c, itemId, input)))
    .handle("update", ({ params, payload: { reason, note } }) => Effect.flatMap(caller(reason), (c) => library.updateHighlight(c, params.id, { note })))
    .handle("delete", ({ params, query }) => Effect.flatMap(caller(query.reason), (c) => library.deleteHighlight(c, params.id)))
}))

const RulesHandlers = HttpApiBuilder.group(Api, "rules", Effect.fn(function*(handlers) {
  const rules = yield* Rules
  return handlers
    .handle("list", () => Effect.flatMap(userId, rules.list))
    .handle("create", ({ payload }) => Effect.flatMap(userId, (id) => rules.create(id, payload)))
    .handle("update", ({ params, payload }) => Effect.flatMap(userId, (id) => rules.update(id, params.id, payload)))
    .handle("delete", ({ params }) => Effect.flatMap(userId, (id) => rules.remove(id, params.id)))
    .handle("run", ({ params }) => Effect.flatMap(userId, (id) => rules.run(id, params.id)))
}))

const FeedsHandlers = HttpApiBuilder.group(Api, "feeds", Effect.fn(function*(handlers) {
  const feeds = yield* Feeds
  return handlers
    .handle("list", () => Effect.flatMap(userId, feeds.list))
    .handle("create", ({ payload }) => Effect.flatMap(userId, (id) => feeds.add(id, payload)))
    .handle("update", ({ params, payload }) => Effect.flatMap(userId, (id) => feeds.update(id, params.id, payload)))
    .handle("delete", ({ params }) => Effect.flatMap(userId, (id) => feeds.remove(id, params.id)))
    .handle("check", ({ params }) => Effect.flatMap(userId, (id) => feeds.check(id, params.id)))
}))

export const LibraryHandlers = Layer.mergeAll(ItemsHandlers, FoldersHandlers, TagsHandlers, HighlightsHandlers, ActivityHandlers, RulesHandlers, FeedsHandlers)
