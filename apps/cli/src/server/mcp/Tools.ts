import { CurrentUser } from "@aruvi/api/Authorization"
import { buildContextPack, UNTRUSTED_NOTICE } from "@aruvi/core/agents/ContextPack"
import { type Folder, folderPaths, type Item, type ItemDetail, readingMinutes } from "@aruvi/api/domain/Item"
import type { Caller } from "@aruvi/core/library/Changes"
import { Library } from "@aruvi/core/library/Library"
import { DateTime, Effect, Schema } from "effect"
import { Tool, Toolkit } from "effect/ai"

/** What a tool returns when it can't do what was asked. The agent sees the message. */
class ToolError extends Schema.TaggedError<ToolError>()("ToolError", { message: Schema.String }) {}

const reason = Schema.optional(Schema.String.annotate({
  description: "Why you're making this change, in a short sentence. It shows in the person's activity log."
}))

const ItemSummary = Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  title: Schema.String,
  url: Schema.NullOr(Schema.String),
  summary: Schema.NullOr(Schema.String),
  tags: Schema.Array(Schema.String),
  ai_tags: Schema.Array(Schema.String),
  folder_id: Schema.NullOr(Schema.String),
  state: Schema.String,
  read_later: Schema.Boolean,
  reading_minutes: Schema.NullOr(Schema.Finite),
  saved_at: Schema.String
})

const toSummary = (item: Item): typeof ItemSummary.Type => ({
  id: item.id,
  type: item.type,
  title: item.title,
  url: item.url,
  summary: item.summary,
  tags: item.tags.filter((tag) => tag.addedBy === "person").map((tag) => tag.name),
  ai_tags: item.tags.filter((tag) => tag.addedBy === "ai").map((tag) => tag.name),
  folder_id: item.folderId,
  state: item.state,
  read_later: item.readLaterAt !== null,
  reading_minutes: readingMinutes(item.wordCount),
  saved_at: DateTime.formatIso(DateTime.makeUnsafe(item.savedAt))
})

const Change = Schema.Struct({ summary: Schema.String, activity_id: Schema.NullOr(Schema.String) })

const common = { dependencies: [CurrentUser], failure: ToolError, failureMode: "error" as const }

const Search = Tool.make("search", {
  description:
    "Search the person's library by words and filters. With no query it lists the newest items. The query also accepts filter syntax: tag:design type:pdf folder:work site:example.com before:2026-06 after:2026-01 is:archived. is:later lists the person's Read later queue.",
  parameters: Schema.Struct({
    query: Schema.optional(Schema.String).annotate({ description: "Words to search for, and any filters" }),
    folder_id: Schema.optional(Schema.String).annotate({ description: "Only items filed directly in this folder, or everything a smart folder's search matches" }),
    tag: Schema.optional(Schema.String),
    type: Schema.optional(Schema.Literals(["link", "note", "image", "pdf"])),
    limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })))
  }),
  success: Schema.Struct({ total: Schema.Finite, items: Schema.Array(ItemSummary) }),
  ...common
}).annotate(Tool.Readonly, true)

const GetItem = Tool.make("get_item", {
  description: "Read one item: its note, tags and the clean text of the saved page or PDF.",
  parameters: Schema.Struct({ id: Schema.String }),
  success: Schema.Struct({
    item: ItemSummary,
    note: Schema.String,
    content: Schema.NullOr(Schema.String),
    content_notice: Schema.String
  }),
  ...common
}).annotate(Tool.Readonly, true)

const RelatedItems = Tool.make("related_items", {
  description: "Find items about the same thing as one item, closest first. Uses meaning when embeddings are on, else shared tags.",
  parameters: Schema.Struct({
    id: Schema.String,
    limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 })))
  }),
  success: Schema.Struct({ items: Schema.Array(ItemSummary) }),
  ...common
}).annotate(Tool.Readonly, true)

const FindLink = Tool.make("find_link", {
  description:
    "Check whether a URL is already in the library before saving it. Tracking parameters, www., the scheme and a trailing slash don't count. Returns the saved item, or null.",
  parameters: Schema.Struct({ url: Schema.String }),
  success: Schema.Struct({ item: Schema.NullOr(ItemSummary) }),
  ...common
}).annotate(Tool.Readonly, true)

const SaveLink = Tool.make("save_link", {
  description:
    "Save a URL to the library. PDF and image URLs become those types. If the URL is already saved, the save merges into that item and moves it to the top.",
  parameters: Schema.Struct({
    url: Schema.String,
    note: Schema.optional(Schema.String).annotate({ description: "A markdown note to keep with the link" }),
    tags: Schema.optional(Schema.Array(Schema.String)),
    folder_id: Schema.optional(Schema.String),
    reason
  }),
  success: Schema.Struct({ item: ItemSummary, merged: Schema.Boolean, change: Change }),
  ...common
})

const SaveNote = Tool.make("save_note", {
  description: "Save text or a snippet as a note item, written in markdown.",
  parameters: Schema.Struct({
    title: Schema.optional(Schema.String),
    text: Schema.String,
    tags: Schema.optional(Schema.Array(Schema.String)),
    folder_id: Schema.optional(Schema.String),
    reason
  }),
  success: Schema.Struct({ item: ItemSummary, change: Change }),
  ...common
})

const UpdateItem = Tool.make("update_item", {
  description:
    "Change an item's title, note, folder, tags, archive state or Read later state. Adding a tag that AI added makes it one of the person's own. Use folder_id null to take it out of its folder.",
  parameters: Schema.Struct({
    id: Schema.String,
    title: Schema.optional(Schema.String),
    note: Schema.optional(Schema.String),
    folder_id: Schema.optional(Schema.NullOr(Schema.String)),
    add_tags: Schema.optional(Schema.Array(Schema.String)),
    remove_tags: Schema.optional(Schema.Array(Schema.String)),
    archived: Schema.optional(Schema.Boolean),
    read_later: Schema.optional(Schema.Boolean).annotate({ description: "true adds to Read later, false marks as read" }),
    reason
  }),
  success: Schema.Struct({ item: ItemSummary, change: Change }),
  ...common
})

const UpdateItems = Tool.make("update_items", {
  description:
    "Move, tag, untag, archive or unarchive many items at once, or add them to Read later or mark them read, as one change the person can undo in one step. Use folder_id null to take them out of their folders.",
  parameters: Schema.Struct({
    ids: Schema.Array(Schema.String).check(Schema.isMinLength(1), Schema.isMaxLength(500)),
    folder_id: Schema.optional(Schema.NullOr(Schema.String)),
    add_tags: Schema.optional(Schema.Array(Schema.String)),
    remove_tags: Schema.optional(Schema.Array(Schema.String)),
    archived: Schema.optional(Schema.Boolean),
    read_later: Schema.optional(Schema.Boolean).annotate({ description: "true adds to Read later, false marks as read" }),
    reason
  }),
  success: Change,
  ...common
})

const TrashItem = Tool.make("trash_item", {
  description: "Move an item to the trash. The person can restore it for 30 days.",
  parameters: Schema.Struct({ id: Schema.String, reason }),
  success: Change,
  ...common
}).annotate(Tool.Destructive, true)

const RestoreItem = Tool.make("restore_item", {
  description: "Move an item back out of the trash.",
  parameters: Schema.Struct({ id: Schema.String, reason }),
  success: Change,
  ...common
})

const smartQuery = Schema.optional(Schema.String.check(Schema.isMaxLength(500))).annotate({
  description: "A smart folder's search, in the same syntax as search's query"
})

const FolderNode = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  parent_id: Schema.NullOr(Schema.String),
  path: Schema.String,
  /** Set for a smart folder: a saved search it always shows the matches of. Items can't be filed in it. */
  query: Schema.NullOr(Schema.String),
  item_count: Schema.Finite
})

const ListFolders = Tool.make("list_folders", {
  description: "List every folder with its id, its path such as work/design, and how many items it holds. A folder with a query is a smart folder: it shows what that search matches, and items can't be filed in it. Tools that take a folder_id also take its path.",
  success: Schema.Struct({ folders: Schema.Array(FolderNode) }),
  ...common
}).annotate(Tool.Readonly, true)

const ListTags = Tool.make("list_tags", {
  description:
    "List the person's own tags and the tags AI added, each with how many items carry it. Prefer existing tags over new ones.",
  success: Schema.Struct({
    tags: Schema.Array(Schema.Struct({ name: Schema.String, count: Schema.Finite })),
    ai_tags: Schema.Array(Schema.Struct({ name: Schema.String, count: Schema.Finite }))
  }),
  ...common
}).annotate(Tool.Readonly, true)

const CreateFolder = Tool.make("create_folder", {
  description:
    "Create a folder, optionally inside another folder. Give a query to make a smart folder instead: a saved search, such as tag:design is:archived, that always shows what matches. Make one only when the person asks.",
  parameters: Schema.Struct({ name: Schema.String, parent_id: Schema.optional(Schema.NullOr(Schema.String)), query: smartQuery, reason }),
  success: Schema.Struct({ folder: FolderNode, change: Change }),
  ...common
})

const UpdateFolder = Tool.make("update_folder", {
  description: "Rename a folder, move it inside another folder (parent_id null moves it to the top level), or change a smart folder's query.",
  parameters: Schema.Struct({
    id: Schema.String,
    name: Schema.optional(Schema.String),
    parent_id: Schema.optional(Schema.NullOr(Schema.String)),
    query: smartQuery,
    reason
  }),
  success: Schema.Struct({ folder: FolderNode, change: Change }),
  ...common
})

const DeleteFolder = Tool.make("delete_folder", {
  description: "Delete a folder by id or path. Its items and subfolders move up one level, so nothing is lost.",
  parameters: Schema.Struct({ id: Schema.String, reason }),
  success: Change,
  ...common
})

const RenameTag = Tool.make("rename_tag", {
  description: "Rename a tag on every item. Renaming it to a tag that already exists merges the two.",
  parameters: Schema.Struct({ from: Schema.String, to: Schema.String, reason }),
  success: Change,
  ...common
})

const DeleteTag = Tool.make("delete_tag", {
  description: "Remove a tag from every item. The items stay.",
  parameters: Schema.Struct({ name: Schema.String, reason }),
  success: Change,
  ...common
})

const Undo = Tool.make("undo", {
  description:
    "Undo a change by the activity_id a tool returned, such as a move you got wrong. The change stays in the activity log, marked undone.",
  parameters: Schema.Struct({ activity_id: Schema.String, reason }),
  success: Change,
  ...common
})

const Redo = Tool.make("redo", {
  description: "Redo a change that was undone, by its activity_id. Use it when an undo went too far.",
  parameters: Schema.Struct({ activity_id: Schema.String, reason }),
  success: Change,
  ...common
})

const ContextPack = Tool.make("context_pack", {
  description:
    "Get a folder or a search as one markdown document: each item as a section with title, URL, tags, note and content, cut to a token budget. Use it to read many items at once.",
  parameters: Schema.Struct({
    folder_id: Schema.optional(Schema.String),
    query: Schema.optional(Schema.String),
    max_tokens: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 500, maximum: 200000 })))
  }),
  success: Schema.Struct({ markdown: Schema.String, items: Schema.Finite, total: Schema.Finite, estimated_tokens: Schema.Finite }),
  ...common
}).annotate(Tool.Readonly, true)

export const AruviToolkit = Toolkit.make(
  Search,
  GetItem,
  RelatedItems,
  FindLink,
  SaveLink,
  SaveNote,
  UpdateItem,
  UpdateItems,
  TrashItem,
  RestoreItem,
  ListFolders,
  ListTags,
  CreateFolder,
  UpdateFolder,
  DeleteFolder,
  RenameTag,
  DeleteTag,
  Undo,
  Redo,
  ContextPack
)

const folderNodes = (folders: ReadonlyArray<Folder>) => {
  const paths = folderPaths(folders)
  return folders.map((folder) => ({
    id: folder.id,
    name: folder.name,
    parent_id: folder.parentId,
    path: paths.get(folder.id)?.join("/") ?? folder.name,
    query: folder.query,
    item_count: folder.itemCount
  }))
}

const asToolError = <A, R>(effect: Effect.Effect<A, { readonly message: string }, R>) =>
  Effect.mapError(effect, (error) => new ToolError({ message: error.message }))

const change = (c: { readonly summary: string; readonly activityId: string | null }) => ({ summary: c.summary, activity_id: c.activityId })

export const AruviToolkitLive = AruviToolkit.toLayer(Effect.gen(function*() {
  const library = yield* Library

  const caller = (reason?: string) =>
    Effect.map(CurrentUser, ({ user, actor }): Caller => ({ userId: user.id, actor, reason }))
  const userId = Effect.map(CurrentUser, ({ user }) => user.id)

  const withFilters = (input: { query?: string | undefined; tag?: string | undefined; type?: string | undefined }) =>
    [input.query ?? "", input.tag === undefined ? "" : `tag:"${input.tag}"`, input.type === undefined ? "" : `type:${input.type}`]
      .join(" ").trim()

  return AruviToolkit.of({
    search: (input) =>
      Effect.gen(function*() {
        const page = yield* library.search(yield* userId, {
          query: withFilters(input),
          folderId: input.folder_id,
          limit: input.limit ?? 20
        }).pipe(asToolError)
        return { total: page.total, items: page.items.map(toSummary) }
      }),
    get_item: ({ id }) =>
      Effect.gen(function*() {
        const item: ItemDetail = yield* library.getItem(yield* userId, id).pipe(asToolError)
        return { item: toSummary(item), note: item.note, content: item.content, content_notice: UNTRUSTED_NOTICE }
      }),
    related_items: ({ id, limit }) =>
      Effect.gen(function*() {
        const items = yield* library.related(yield* userId, id, limit ?? 5).pipe(asToolError)
        return { items: items.map(toSummary) }
      }),
    find_link: ({ url }) =>
      Effect.gen(function*() {
        const item = yield* library.findLink(yield* userId, url).pipe(asToolError)
        return { item: item === null ? null : toSummary(item) }
      }),
    save_link: ({ reason, folder_id, ...input }) =>
      Effect.gen(function*() {
        const result = yield* library.saveLink(yield* caller(reason), { ...input, folderId: folder_id }).pipe(asToolError)
        return { item: toSummary(result.item), merged: result.merged, change: change(result.change) }
      }),
    save_note: ({ reason, folder_id, text, ...input }) =>
      Effect.gen(function*() {
        const result = yield* library.saveNote(yield* caller(reason), { ...input, note: text, folderId: folder_id }).pipe(asToolError)
        return { item: toSummary(result.item), change: change(result.change) }
      }),
    update_item: ({ id, reason, folder_id, add_tags, remove_tags, read_later, ...patch }) =>
      Effect.gen(function*() {
        const result = yield* library.updateItem(yield* caller(reason), id, {
          ...patch,
          folderId: folder_id,
          addTags: add_tags,
          removeTags: remove_tags,
          readLater: read_later
        })
          .pipe(asToolError)
        return { item: toSummary(result.item), change: change(result.change) }
      }),
    update_items: ({ ids, reason, folder_id, add_tags, remove_tags, archived, read_later }) =>
      Effect.flatMap(caller(reason), (c) =>
        library.updateItems(c, ids, { folderId: folder_id, addTags: add_tags, removeTags: remove_tags, archived, readLater: read_later })
      ).pipe(asToolError, Effect.map(change)),
    trash_item: ({ id, reason }) =>
      Effect.flatMap(caller(reason), (c) => library.trashItems(c, [id])).pipe(asToolError, Effect.map(change)),
    restore_item: ({ id, reason }) =>
      Effect.flatMap(caller(reason), (c) => library.restoreItems(c, [id])).pipe(asToolError, Effect.map(change)),
    list_folders: () =>
      Effect.gen(function*() {
        return { folders: folderNodes(yield* library.listFolders(yield* userId)) }
      }),
    list_tags: () =>
      Effect.gen(function*() {
        const tags = yield* library.listTags(yield* userId)
        return {
          tags: tags.filter((t) => t.personCount > 0).map((t) => ({ name: t.name, count: t.personCount })),
          ai_tags: tags.filter((t) => t.aiCount > 0).map((t) => ({ name: t.name, count: t.aiCount }))
        }
      }),
    create_folder: ({ name, parent_id, query, reason }) =>
      Effect.gen(function*() {
        const c = yield* caller(reason)
        const result = yield* library.createFolder(c, { name, parentId: parent_id, query }).pipe(asToolError)
        const node = folderNodes(yield* library.listFolders(c.userId)).find((f) => f.id === result.folder.id)!
        return { folder: node, change: change(result.change) }
      }),
    update_folder: ({ id, name, parent_id, query, reason }) =>
      Effect.gen(function*() {
        const c = yield* caller(reason)
        const result = yield* library.updateFolder(c, id, { name, parentId: parent_id, query }).pipe(asToolError)
        const node = folderNodes(yield* library.listFolders(c.userId)).find((f) => f.id === result.folder.id)!
        return { folder: node, change: change(result.change) }
      }),
    delete_folder: ({ id, reason }) =>
      Effect.gen(function*() {
        const c = yield* caller(reason)
        const folder = yield* library.findFolder(c.userId, id)
        if (folder === null || folder === undefined) return yield* new ToolError({ message: "Choose a folder to delete." })
        return change(yield* library.deleteFolder(c, folder.id))
      }).pipe(asToolError),
    rename_tag: ({ from, to, reason }) =>
      Effect.flatMap(caller(reason), (c) => library.renameTag(c, from, to)).pipe(asToolError, Effect.map(change)),
    delete_tag: ({ name, reason }) =>
      Effect.flatMap(caller(reason), (c) => library.deleteTag(c, name)).pipe(asToolError, Effect.map(change)),
    undo: ({ activity_id, reason }) =>
      Effect.flatMap(caller(reason), (c) => library.undo(c, activity_id)).pipe(asToolError, Effect.map(change)),
    redo: ({ activity_id, reason }) =>
      Effect.flatMap(caller(reason), (c) => library.redo(c, activity_id)).pipe(asToolError, Effect.map(change)),
    context_pack: ({ folder_id, query, max_tokens }) =>
      Effect.gen(function*() {
        const pack = yield* buildContextPack(library, yield* userId, {
          query: query ?? "",
          folderId: folder_id ?? null,
          maxTokens: max_tokens ?? 8000
        }).pipe(asToolError)
        return { markdown: pack.markdown, items: pack.items, total: pack.total, estimated_tokens: pack.estimatedTokens }
      })
  })
}))
