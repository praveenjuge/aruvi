import { Effect, FileSystem, Option, Path, Stdio, Stream } from "effect"
import { ItemSort } from "@aruvi/api/domain/Item"
import { MAX_FILE_SIZE } from "@aruvi/core/files/FileTypes"
import { MAX_IMPORT_SIZE } from "@aruvi/core/import/Import"
import { Argument, Command, Flag } from "effect/cli"
import { itemDetail, itemLines, shortId } from "./Format.ts"
import { confirm, fail, folder, ids, print, reason, repeated, yes } from "./Root.ts"
import { Aruvi } from "./Session.ts"

/** `folderId` only when `--folder` was given. The server resolves a path such as `work/design`, and `/` is the top level. */
const inFolder = (folder: Option.Option<string>) => Option.match(folder, { onNone: () => ({}), onSome: (folderId) => ({ folderId }) })

const readStdin = Effect.gen(function*() {
  const stdio = yield* Stdio.Stdio
  return yield* stdio.stdin.pipe(Stream.decodeText(), Stream.mkString, Effect.orDie)
})

/** A file on disk as the `File` an upload form sends. A file over `maxBytes` isn't read at all. */
const readUpload = (file: string, maxBytes: number, tooLarge: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    if (Number((yield* fs.stat(file)).size) > maxBytes) return { tooLarge }
    const bytes = yield* fs.readFile(file)
    return new File([new Uint8Array(bytes)], path.basename(file))
  }).pipe(
    Effect.catch(() => fail(`Couldn't read ${file}.`)),
    Effect.filterOrElse((result): result is File => result instanceof File, (result) => fail(result.tooLarge))
  )

const megabytes = (bytes: number) => `${bytes / 1024 / 1024} MB`

/** The flags of `edit` that change one item at a time. */
const one = (input: { title: Option.Option<string>; note: Option.Option<string>; url: Option.Option<string> }) => ({
  title: Option.getOrUndefined(input.title),
  note: Option.getOrUndefined(input.note),
  url: Option.getOrUndefined(input.url)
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
  Effect.fn("aruvi.save")(function*(input) {
    const aruvi = yield* Aruvi
    const fs = yield* FileSystem.FileSystem
    const common = {
      title: Option.getOrUndefined(input.title),
      ...inFolder(input.folder),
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
      form.append("file", yield* readUpload(target, MAX_FILE_SIZE, `Files can be at most ${megabytes(MAX_FILE_SIZE)}.`))
      if (common.title !== undefined) form.append("title", common.title)
      if (Option.isSome(input.note)) form.append("note", input.note.value)
      if (tags !== undefined) form.append("tags", tags.join(","))
      if (Option.isSome(input.folder)) form.append("folderId", input.folder.value)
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
    sort: Flag.Literals("sort", ItemSort.literals).pipe(
      Flag.withDescription("newest or oldest saved, title, site, or updated for recently changed. Searches rank best matches first without it."),
      Flag.optional
    ),
    limit: Flag.Int("limit").pipe(Flag.withAlias("n"), Flag.withDescription("How many to show"), Flag.withDefault(20))
  },
  Effect.fn("aruvi.search")(function*({ folder, limit, query, sort, state }) {
    const page = yield* (yield* Aruvi).call((client) =>
      client.items.search({
        query: {
          q: query.join(" ") || undefined,
          folder: Option.getOrUndefined(folder),
          state: Option.getOrUndefined(state),
          sort: Option.getOrUndefined(sort),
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
    { command: "aruvi search effect schema tag:typescript", description: "Search with words and a tag filter" },
    { command: "aruvi search is:later", description: "Your Read later queue" },
    { command: "aruvi search is:pinned", description: "Your pinned items" },
    { command: "aruvi search --folder reading --sort oldest", description: "A folder, oldest saves first" },
    { command: "aruvi search -- is:untagged -site:youtube.com", description: "Items with no tags, leaving out YouTube. Put -- before a search with - filters" }
  ])
)

const get = Command.make(
  "get",
  { id: Argument.String("id").pipe(Argument.withDescription("The item's id, short or full")) },
  Effect.fn("aruvi.get")(function*({ id }) {
    const item = yield* (yield* Aruvi).call((client) => client.items.get({ params: { id } }))
    yield* print(item, itemDetail)
  })
).pipe(Command.withDescription("Show an item with its note and saved text"))

const related = Command.make(
  "related",
  {
    id: Argument.String("id").pipe(Argument.withDescription("The item's id, short or full")),
    limit: Flag.Int("limit").pipe(Flag.withAlias("n"), Flag.withDescription("How many to show"), Flag.withDefault(5))
  },
  Effect.fn("aruvi.related")(function*({ id, limit }) {
    const items = yield* (yield* Aruvi).call((client) => client.items.related({ params: { id }, query: { limit } }))
    yield* print(items, (list) => list.length === 0 ? "Nothing related yet." : itemLines(list))
  })
).pipe(
  Command.withDescription("Show items about the same thing as one item"),
  Command.withExamples([{ command: "aruvi related 3f9c2a1b", description: "Five items closest to this one" }])
)

/** `none`, a number of days, or a date, as the time a reminder comes due: 9 in the morning, local time. */
const reminderTime = (text: string) => {
  if (text === "none") return Effect.succeed(null)
  const at = new Date()
  if (/^\d{1,4}$/.test(text)) at.setDate(at.getDate() + Number(text))
  else if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const [year, month, day] = text.split("-").map(Number)
    at.setFullYear(year!, month! - 1, day!)
  } else return fail("--remind takes a number of days, a date such as 2026-12-24, or none.")
  at.setHours(9, 0, 0, 0)
  return Effect.succeed(at.getTime())
}

const shuffle = Command.make(
  "shuffle",
  { limit: Flag.Int("limit").pipe(Flag.withAlias("n"), Flag.withDescription("How many to show"), Flag.withDefault(1)) },
  Effect.fn("aruvi.shuffle")(function*({ limit }) {
    const picked = yield* (yield* Aruvi).call((client) => client.items.shuffle({ query: { limit: Math.min(Math.max(limit, 1), 20) } }))
    yield* print(picked, ({ items, left }) =>
      items.length === 0 ? "Nothing old to look at. Saves older than two weeks come up here." : `${itemLines(items)}\n\n${left} old saves to look at. Keep one with aruvi keep <id>.`)
  })
).pipe(Command.withDescription("Show old saves at random, to keep or let go"))

const keep = Command.make(
  "keep",
  { ids },
  Effect.fn("aruvi.keep")(function*(input) {
    yield* (yield* Aruvi).call((client) => client.items.keep({ payload: { ids: input.ids } }))
    yield* print({ kept: input.ids }, () => "Kept. It won't come up in shuffle for three months.")
  })
).pipe(Command.withDescription("Keep old saves that came up in shuffle"))

const edit = Command.make(
  "edit",
  {
    ids,
    title: Flag.String("title").pipe(Flag.withDescription("A new title"), Flag.optional),
    note: Flag.String("note").pipe(Flag.withDescription("Replace the note"), Flag.optional),
    url: Flag.String("url").pipe(Flag.withDescription("A link's new address. The page is fetched again."), Flag.optional),
    cover: Flag.String("cover").pipe(
      Flag.withDescription("A link's cover: an image's web address, an image file to upload, or none for the page's own"),
      Flag.optional
    ),
    tag: repeated("tag", "Add a tag. Repeat it for more."),
    untag: repeated("untag", "Remove a tag. Repeat it for more."),
    folder: folder("Move to this folder, or / for none"),
    archive: Flag.Boolean("archive").pipe(Flag.withDescription("Archive, or --no-archive to bring back"), Flag.optional),
    later: Flag.Boolean("later").pipe(Flag.withDescription("Add to Read later, or --no-later to mark as read"), Flag.optional),
    pin: Flag.Boolean("pin").pipe(Flag.withDescription("Pin, or --no-pin to unpin"), Flag.optional),
    remind: Flag.String("remind").pipe(
      Flag.withDescription("Bring it back to Read later in so many days or on a date such as 2026-12-24, at 9 in the morning, or none to clear it"),
      Flag.optional
    ),
    reason
  },
  Effect.fn("aruvi.edit")(function*(input) {
    const aruvi = yield* Aruvi
    const remindAt = Option.isNone(input.remind) ? undefined : yield* reminderTime(input.remind.value)
    const patch = {
      ...(remindAt === undefined ? {} : { remindAt }),
      ...inFolder(input.folder),
      archived: Option.getOrUndefined(input.archive),
      readLater: Option.getOrUndefined(input.later),
      pinned: Option.getOrUndefined(input.pin),
      addTags: input.tag.length > 0 ? input.tag : undefined,
      removeTags: input.untag.length > 0 ? input.untag : undefined,
      reason: Option.getOrUndefined(input.reason)
    }
    const cover = Option.getOrUndefined(input.cover)
    const coverFile = cover === undefined || cover === "none"
      ? false
      : yield* (yield* FileSystem.FileSystem).stat(cover).pipe(Effect.map((info) => info.type === "File"), Effect.orElseSucceed(() => false))
    if ([input.title, input.note, input.url, input.cover].some(Option.isSome)) {
      if (input.ids.length > 1) return yield* fail("--title, --note, --url and --cover change one item at a time.")
      const id = input.ids[0]!
      if (coverFile) {
        // The cover is its own upload, after any other changes. An update with none changes nothing.
        yield* aruvi.call((client) => client.items.update({ params: { id }, payload: { ...patch, ...one(input) } }))
        const form = new FormData()
        form.append("file", yield* readUpload(cover!, MAX_FILE_SIZE, `Files can be at most ${megabytes(MAX_FILE_SIZE)}.`))
        if (patch.reason !== undefined) form.append("reason", patch.reason)
        const covered = yield* aruvi.call((client) => client.items.cover({ params: { id }, payload: form }))
        return yield* print(covered, (s) => s.change.summary)
      }
      const coverUrl = cover === undefined ? {} : { coverUrl: cover === "none" ? null : cover }
      const saved = yield* aruvi.call((client) => client.items.update({ params: { id }, payload: { ...patch, ...coverUrl, ...one(input) } }))
      return yield* print(saved, (s) => s.change.summary)
    }
    if (Option.isNone(input.folder) && patch.archived === undefined && patch.readLater === undefined && patch.pinned === undefined && remindAt === undefined && patch.addTags === undefined && patch.removeTags === undefined) {
      return yield* fail("Nothing to change. See `aruvi edit --help`.")
    }
    const change = yield* aruvi.call((client) => client.items.bulk({ payload: { ...patch, ids: input.ids } }))
    yield* print(change, (c) => c.summary)
  })
).pipe(
  Command.withDescription("Change the title, note, tags or folder of items, a link's address or cover, archive or pin them, or add them to Read later"),
  Command.withExamples([
    { command: "aruvi edit 3f9c0a12 --tag reading --untag later", description: "Change an item's tags" },
    { command: "aruvi edit 3f9c0a12 7b1e44d0 --folder work/design", description: "Move two items" },
    { command: "aruvi edit 3f9c0a12 --archive", description: "Archive an item" },
    { command: "aruvi edit 3f9c0a12 --later", description: "Add an item to Read later" },
    { command: "aruvi edit 3f9c0a12 --pin", description: "Pin an item" },
    { command: "aruvi edit 3f9c0a12 --url https://example.com/moved", description: "Change a link's address and fetch it again" },
    { command: "aruvi edit 3f9c0a12 --cover ~/Pictures/cover.png", description: "Upload a cover for a link" }
  ])
)

const refetch = Command.make(
  "refetch",
  {
    ids,
    wayback: Flag.Boolean("wayback").pipe(Flag.withDescription("Read the Wayback Machine's copy from about when it was saved, for a page that's gone"), Flag.withDefault(false)),
    reason
  },
  Effect.fn("aruvi.refetch")(function*({ ids, wayback, reason }) {
    const change = yield* (yield* Aruvi).call((client) =>
      client.items.refetch({ payload: { ids, ...(wayback ? { from: "wayback" as const } : {}), reason: Option.getOrUndefined(reason) } }))
    yield* print(change, (c) => c.summary)
  })
).pipe(
  Command.withDescription("Fetch links again, to retry a failed fetch or pick up a page that changed"),
  Command.withExamples([
    { command: "aruvi refetch 3f9c0a12", description: "Fetch a link's page again" },
    { command: "aruvi refetch 3f9c0a12 --wayback", description: "Read a dead page from the Wayback Machine" },
    { command: "aruvi search is:broken", description: "Find links whose page is gone" }
  ])
)

const trash = Command.make(
  "trash",
  { ids, reason },
  Effect.fn("aruvi.trash")(function*({ ids, reason }) {
    const change = yield* (yield* Aruvi).call((client) => client.items.trash({ payload: { ids, reason: Option.getOrUndefined(reason) } }))
    yield* print(change, (c) => c.summary)
  })
).pipe(Command.withDescription("Move items to the trash. They can be restored for 30 days."))

const restore = Command.make(
  "restore",
  { ids, reason },
  Effect.fn("aruvi.restore")(function*({ ids, reason }) {
    const change = yield* (yield* Aruvi).call((client) => client.items.restore({ payload: { ids, reason: Option.getOrUndefined(reason) } }))
    yield* print(change, (c) => c.summary)
  })
).pipe(Command.withDescription("Bring items back from the trash"))

const deleteForever = Command.make(
  "delete",
  { ids, yes, reason },
  Effect.fn("aruvi.delete")(function*({ ids, reason, yes }) {
    const sure = yield* confirm(yes, `Delete ${ids.length === 1 ? "this item" : `${ids.length} items`} for good?`)
    if (!sure) return yield* print({ deleted: false }, () => "Nothing was deleted.")
    const change = yield* (yield* Aruvi).call((client) => client.items.deleteForever({ payload: { ids, reason: Option.getOrUndefined(reason) } }))
    yield* print(change, (c) => c.summary)
  })
).pipe(Command.withDescription("Delete items in the trash for good. This can't be undone."))

const emptyTrash = Command.make(
  "empty-trash",
  { yes },
  Effect.fn("aruvi.emptyTrash")(function*({ yes }) {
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
  Effect.fn("aruvi.context")(function*({ folder, maxTokens, query }) {
    const pack = yield* (yield* Aruvi).call((client) =>
      client.items.contextPack({ query: { q: query.join(" ") || undefined, folder: Option.getOrUndefined(folder), maxTokens } }))
    yield* print(pack, (p) => p.markdown)
  })
).pipe(
  Command.withDescription("Print a topic or folder as one Markdown document, to paste into an AI chat"),
  Command.withExamples([{ command: "aruvi context --folder research | pbcopy", description: "Copy a folder for an AI chat" }])
)

const importFile = Command.make(
  "import",
  {
    file: Argument.String("file").pipe(Argument.withDescription("A browser's bookmarks file, a CSV or JSON export with a url column, or a list of addresses")),
    reason
  },
  Effect.fn("aruvi.import")(function*(input) {
    const aruvi = yield* Aruvi
    const fs = yield* FileSystem.FileSystem
    const isFile = yield* fs.stat(input.file).pipe(Effect.map((info) => info.type === "File"), Effect.orElseSucceed(() => false))
    if (!isFile) return yield* fail(`There's no file at ${input.file}.`)
    const form = new FormData()
    form.append("file", yield* readUpload(input.file, MAX_IMPORT_SIZE, `Import files can be at most ${megabytes(MAX_IMPORT_SIZE)}.`))
    if (Option.isSome(input.reason)) form.append("reason", input.reason.value)
    const result = yield* aruvi.call((client) => client.items.import({ payload: form }))
    yield* print(result, (r) => r.change.activityId === null ? r.change.summary : `${r.change.summary}  ${shortId(r.change.activityId)}`)
  })
).pipe(
  Command.withDescription("Import links from a bookmarks file or a CSV from Pocket, Instapaper or Raindrop"),
  Command.withExamples([
    { command: "aruvi import ~/Downloads/bookmarks.html", description: "Import a browser's bookmarks, folders and all" },
    { command: "aruvi import pocket.csv", description: "Import a CSV export" },
    { command: "aruvi import pinboard.json", description: "Import a JSON export" },
    { command: "aruvi import links.txt", description: "Import a list of addresses, one a line" }
  ])
)

export const itemCommands = [save, importFile, search, get, related, edit, refetch, trash, restore, deleteForever, emptyTrash, context, shuffle, keep] as const
