import { Effect, FileSystem, Option, Path, Stdio, Stream } from "effect"
import { Argument, Command, Flag } from "effect/cli"
import { resolveFolderFlag } from "./Folders.ts"
import { folderPaths, itemDetail, itemLines, shortId } from "./Format.ts"
import { print } from "./Root.ts"
import { Aruvi, fail } from "./Session.ts"
import { confirm, folder, ids, reason, repeated, yes } from "./Shared.ts"

/**
 * `folderId` only when `--folder` was given. Left in as `undefined`, the JSON
 * encoding sends `null`, which moves the item to the top level.
 */
const inFolder = (folderId: string | null | undefined) => folderId === undefined ? {} : { folderId }

const readStdin = Effect.gen(function*() {
  const stdio = yield* Stdio.Stdio
  return yield* stdio.stdin.pipe(Stream.decodeText(), Stream.mkString, Effect.orDie)
})

const save = Command.make(
  "save",
  {
    target: Argument.String("target").pipe(
      Argument.withDescription("A web address, an image or PDF to upload, or - to read a note from standard input"),
      Argument.optional
    ),
    title: Flag.String("title").pipe(Flag.withDescription("A title of your own"), Flag.optional),
    note: Flag.String("note").pipe(
      Flag.withDescription("A note to keep with it. With no target, the note is what's saved."),
      Flag.optional
    ),
    tag: repeated("tag", "Add a tag. Repeat it for more."),
    folder: folder("The folder to save into, such as work/design"),
    reason
  },
  Effect.fn(function*(input) {
    const aruvi = yield* Aruvi
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const folderId = yield* resolveFolderFlag(input.folder)
    const common = {
      title: Option.getOrUndefined(input.title),
      ...inFolder(folderId),
      reason: Option.getOrUndefined(input.reason)
    }
    const tags = input.tag.length > 0 ? input.tag : undefined
    const target = Option.getOrUndefined(input.target)

    if (target === undefined || target === "-") {
      if (target === "-" && Option.isSome(input.note)) return yield* fail("Use - or --note for the note, not both.")
      const note = target === "-" ? yield* readStdin : Option.getOrUndefined(input.note)
      if (note === undefined) return yield* fail("Give a web address, a file or a note to save. See `aruvi save --help`.")
      const saved = yield* aruvi.call((client) => client.items.saveNote({ payload: { ...common, note, tags } }))
      return yield* print(saved, (s) => `${s.change.summary}  ${shortId(s.item.id)}`)
    }

    const isFile = yield* fs.stat(target).pipe(Effect.map((info) => info.type === "File"), Effect.orElseSucceed(() => false))
    if (isFile) {
      const form = new FormData()
      form.append("file", Bun.file(target), path.basename(target))
      if (common.title !== undefined) form.append("title", common.title)
      if (Option.isSome(input.note)) form.append("note", input.note.value)
      if (tags !== undefined) form.append("tags", tags.join(","))
      if (typeof folderId === "string") form.append("folderId", folderId)
      if (common.reason !== undefined) form.append("reason", common.reason)
      const saved = yield* aruvi.call((client) => client.items.upload({ payload: form }))
      return yield* print(saved, (s) => `${s.change.summary}  ${shortId(s.item.id)}`)
    }

    const saved = yield* aruvi.call((client) =>
      client.items.saveLink({ payload: { ...common, url: target, note: Option.getOrUndefined(input.note), tags } }))
    yield* print(saved, (s) => `${s.change.summary}  ${shortId(s.item.id)}`)
  })
).pipe(
  Command.withDescription("Save a link, upload an image or PDF, or write a note"),
  Command.withExamples([
    { command: "aruvi save https://example.com/article --tag reading", description: "Save a link with a tag" },
    { command: "aruvi save ~/Downloads/paper.pdf --folder research", description: "Upload a PDF into a folder" },
    { command: "aruvi save --note \"Call the bakery\"", description: "Write a short note" },
    { command: "pbpaste | aruvi save - --title \"Snippet\"", description: "Save a note from standard input" }
  ])
)

const search = Command.make(
  "search",
  {
    query: Argument.String("query").pipe(
      Argument.withDescription("Words or filters such as tag:design type:pdf before:2026-06. Leave it out for your newest items."),
      Argument.variadic()
    ),
    folder: folder("Only look in this folder"),
    state: Flag.Literals("state", ["active", "archived", "trashed"]).pipe(
      Flag.withDescription("Look at archived or trashed items instead"),
      Flag.optional
    ),
    limit: Flag.Int("limit").pipe(Flag.withAlias("n"), Flag.withDescription("How many to show"), Flag.withDefault(20))
  },
  Effect.fn(function*({ folder, limit, query, state }) {
    const folderId = yield* resolveFolderFlag(folder)
    const page = yield* (yield* Aruvi).call((client) =>
      client.items.search({
        query: {
          q: query.join(" ") || undefined,
          folder: folderId ?? undefined,
          state: Option.getOrUndefined(state),
          limit
        }
      }))
    yield* print(page, ({ items, total }) => {
      if (items.length === 0) return query.length > 0 ? "Nothing matches that." : "Nothing here yet. Save something with `aruvi save <url>`."
      const more = total > items.length ? `\n\nShowing ${items.length} of ${total}. Use --limit to see more.` : ""
      return itemLines(items) + more
    })
  })
).pipe(
  Command.withDescription("Search your library, or list your newest items"),
  Command.withExamples([
    { command: "aruvi search", description: "Your 20 newest items" },
    { command: "aruvi search effect schema tag:typescript", description: "Search with words and a tag filter" }
  ])
)

const get = Command.make(
  "get",
  { id: Argument.String("id").pipe(Argument.withDescription("The item's id, short or full")) },
  Effect.fn(function*({ id }) {
    const aruvi = yield* Aruvi
    const item = yield* aruvi.call((client) => client.items.get({ params: { id } }))
    const folderPath = item.folderId === null
      ? undefined
      : folderPaths(yield* aruvi.call((client) => client.folders.list())).get(item.folderId)
    yield* print(item, (i) => itemDetail(i, folderPath))
  })
).pipe(Command.withDescription("Show an item with its note and saved text"))

const edit = Command.make(
  "edit",
  {
    ids,
    title: Flag.String("title").pipe(Flag.withDescription("A new title"), Flag.optional),
    note: Flag.String("note").pipe(Flag.withDescription("Replace the note"), Flag.optional),
    tag: repeated("tag", "Add a tag. Repeat it for more."),
    untag: repeated("untag", "Remove a tag. Repeat it for more."),
    folder: folder("Move to this folder, or / for none"),
    archive: Flag.Boolean("archive").pipe(Flag.withDescription("Archive, or --no-archive to bring back"), Flag.optional),
    reason
  },
  Effect.fn(function*(input) {
    const aruvi = yield* Aruvi
    const folderId = yield* resolveFolderFlag(input.folder)
    const archived = Option.getOrUndefined(input.archive)
    const why = Option.getOrUndefined(input.reason)

    if (Option.isSome(input.title) || Option.isSome(input.note)) {
      if (input.ids.length > 1) return yield* fail("--title and --note change one item at a time.")
      const id = input.ids[0]!
      let tags: Array<string> | undefined
      if (input.tag.length > 0 || input.untag.length > 0) {
        const item = yield* aruvi.call((client) => client.items.get({ params: { id } }))
        const mine = item.tags.filter((tag) => tag.addedBy === "person").map((tag) => tag.name)
        tags = [...new Set([...mine, ...input.tag])].filter((tag) => !input.untag.includes(tag))
      }
      const saved = yield* aruvi.call((client) =>
        client.items.update({
          params: { id },
          payload: { title: Option.getOrUndefined(input.title), note: Option.getOrUndefined(input.note), ...inFolder(folderId), archived, tags, reason: why }
        }))
      return yield* print(saved, (s) => s.change.summary)
    }

    if (input.tag.length === 0 && input.untag.length === 0 && folderId === undefined && archived === undefined) {
      return yield* fail("Nothing to change. See `aruvi edit --help`.")
    }
    const change = yield* aruvi.call((client) =>
      client.items.bulk({
        payload: {
          ids: input.ids,
          ...inFolder(folderId),
          archived,
          addTags: input.tag.length > 0 ? input.tag : undefined,
          removeTags: input.untag.length > 0 ? input.untag : undefined,
          reason: why
        }
      }))
    yield* print(change, (c) => c.summary)
  })
).pipe(
  Command.withDescription("Change the title, note, tags or folder of items, or archive them"),
  Command.withExamples([
    { command: "aruvi edit 3f9c0a12 --tag reading --untag later", description: "Change an item's tags" },
    { command: "aruvi edit 3f9c0a12 7b1e44d0 --folder work/design", description: "Move two items" },
    { command: "aruvi edit 3f9c0a12 --archive", description: "Archive an item" }
  ])
)

const trash = Command.make(
  "trash",
  { ids, reason },
  Effect.fn(function*({ ids, reason }) {
    const change = yield* (yield* Aruvi).call((client) => client.items.trash({ payload: { ids, reason: Option.getOrUndefined(reason) } }))
    yield* print(change, (c) => c.summary)
  })
).pipe(Command.withDescription("Move items to the trash. They can be restored for 30 days."))

const restore = Command.make(
  "restore",
  { ids, reason },
  Effect.fn(function*({ ids, reason }) {
    const change = yield* (yield* Aruvi).call((client) => client.items.restore({ payload: { ids, reason: Option.getOrUndefined(reason) } }))
    yield* print(change, (c) => c.summary)
  })
).pipe(Command.withDescription("Bring items back from the trash"))

const deleteForever = Command.make(
  "delete",
  { ids, yes, reason },
  Effect.fn(function*({ ids, reason, yes }) {
    const sure = yield* confirm(yes, `Delete ${ids.length === 1 ? "this item" : `${ids.length} items`} for good?`)
    if (!sure) return yield* print({ deleted: false }, () => "Nothing was deleted.")
    const change = yield* (yield* Aruvi).call((client) => client.items.deleteForever({ payload: { ids, reason: Option.getOrUndefined(reason) } }))
    yield* print(change, (c) => c.summary)
  })
).pipe(Command.withDescription("Delete items in the trash for good. This can't be undone."))

const emptyTrash = Command.make(
  "empty-trash",
  { yes },
  Effect.fn(function*({ yes }) {
    const sure = yield* confirm(yes, "Empty the trash? This can't be undone.")
    if (!sure) return yield* print({ deleted: false }, () => "The trash is as it was.")
    const change = yield* (yield* Aruvi).call((client) => client.items.emptyTrash())
    yield* print(change, (c) => c.summary)
  })
).pipe(Command.withDescription("Delete everything in the trash for good"))

const context = Command.make(
  "context",
  {
    query: Argument.String("query").pipe(Argument.withDescription("Words or filters to gather items by"), Argument.variadic()),
    folder: folder("Gather a folder"),
    maxTokens: Flag.Int("max-tokens").pipe(Flag.withDescription("Stop at about this many tokens"), Flag.withDefault(8000))
  },
  Effect.fn(function*({ folder, maxTokens, query }) {
    const folderId = yield* resolveFolderFlag(folder)
    const pack = yield* (yield* Aruvi).call((client) =>
      client.items.contextPack({ query: { q: query.join(" ") || undefined, folder: folderId ?? undefined, maxTokens } }))
    yield* print(pack, (p) => p.markdown)
  })
).pipe(
  Command.withDescription("Print a topic or folder as one Markdown document, to paste into an AI chat"),
  Command.withExamples([{ command: "aruvi context --folder research | pbcopy", description: "Copy a folder for an AI chat" }])
)

export const itemCommands = [save, search, get, edit, trash, restore, deleteForever, emptyTrash, context] as const
