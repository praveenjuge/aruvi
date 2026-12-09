import { Effect, FileSystem, Option, Stream } from "effect"
import { Argument, Command, Flag } from "effect/cli"
import { activityLines } from "./Format.ts"
import { fail, print } from "./Root.ts"
import { Aruvi } from "./Session.ts"

const activity = Command.make(
  "activity",
  { limit: Flag.Int("limit").pipe(Flag.withAlias("n"), Flag.withDescription("How many changes to show"), Flag.withDefault(20)) },
  Effect.fn("aruvi.activity")(function*({ limit }) {
    const page = yield* (yield* Aruvi).call((client) => client.activity.list({ query: { limit } }))
    yield* print(page, ({ entries }) => entries.length === 0 ? "No changes yet." : activityLines(entries))
  })
).pipe(Command.withDescription("Show recent changes to your library, by you and your agents"))

const highlights = Command.make(
  "highlights",
  {
    item: Flag.String("item").pipe(Flag.withDescription("Only this item's, by its id"), Flag.optional),
    limit: Flag.Int("limit").pipe(Flag.withAlias("n"), Flag.withDescription("How many to show"), Flag.withDefault(20))
  },
  Effect.fn("aruvi.highlights")(function*({ item, limit }) {
    const page = yield* (yield* Aruvi).call((client) =>
      client.highlights.list({ query: { limit, ...(Option.isSome(item) ? { item: item.value } : {}) } })
    )
    yield* print(page, ({ highlights }) =>
      highlights.length === 0 ? "No highlights yet." : highlights.map((highlight) =>
        [
          `“${highlight.quote.replace(/\s+/g, " ")}”`,
          `  — ${highlight.item.title || highlight.item.url || "Untitled"}`,
          highlight.note === "" ? undefined : `  ${highlight.note}`
        ].filter((line) => line !== undefined).join("\n")
      ).join("\n\n"))
  })
).pipe(Command.withDescription("Show passages you highlighted, newest first"))

const undo = Command.make(
  "undo",
  {
    id: Argument.String("id").pipe(
      Argument.withDescription("The change to undo, as `aruvi activity` shows it. Leave it out to undo your latest change."),
      Argument.optional
    )
  },
  Effect.fn("aruvi.undo")(function*({ id }) {
    const aruvi = yield* Aruvi
    let target = Option.getOrUndefined(id)
    if (target === undefined) {
      const { entries } = yield* aruvi.call((client) => client.activity.list({ query: { limit: 50 } }))
      const latest = entries.find((entry) => entry.canUndo)
      if (latest === undefined) return yield* fail("There's nothing to undo. Pick a change from `aruvi activity`.")
      target = latest.id
    }
    const change = yield* aruvi.call((client) => client.activity.undo({ params: { id: target }, query: {} }))
    yield* print(change, (c) => c.summary)
  })
).pipe(Command.withDescription("Undo a change. It stays in the log, marked undone, and `aruvi redo` brings it back."))

const redo = Command.make(
  "redo",
  {
    id: Argument.String("id").pipe(
      Argument.withDescription("The change to redo, as `aruvi activity` shows it. Leave it out to redo your last undo."),
      Argument.optional
    )
  },
  Effect.fn("aruvi.redo")(function*({ id }) {
    const aruvi = yield* Aruvi
    let target = Option.getOrUndefined(id)
    if (target === undefined) {
      const { entries } = yield* aruvi.call((client) => client.activity.list({ query: { limit: 50 } }))
      const lastUndone = entries
        .filter((entry) => entry.canRedo)
        .reduce<typeof entries[number] | undefined>((last, entry) => last === undefined || entry.undoneAt! > last.undoneAt! ? entry : last, undefined)
      if (lastUndone === undefined) return yield* fail("There's nothing to redo.")
      target = lastUndone.id
    }
    const change = yield* aruvi.call((client) => client.activity.redo({ params: { id: target }, query: {} }))
    yield* print(change, (c) => c.summary)
  })
).pipe(Command.withDescription("Redo a change you undid"))

const suggestedName = (headers: { readonly "content-disposition": string }) =>
  /filename="([^"]+)"/.exec(headers["content-disposition"])?.[1]

const extensions = { markdown: "tar.gz", logseq: "tar.gz", csv: "csv", epub: "epub", bookmarks: "html" } as const

const exportLibrary = Command.make(
  "export",
  {
    format: Argument.Literals("format", ["markdown", "logseq", "csv", "epub", "bookmarks"]).pipe(
      Argument.withDescription(
        "markdown: a .tar.gz of Markdown files and originals. logseq: the same as Logseq pages. csv: one row an item, for Notion or a spreadsheet. epub: Read later, or --folder, as an e-book. bookmarks: an HTML file any browser imports."
      )
    ),
    folder: Flag.String("folder").pipe(Flag.withDescription("For epub: a folder's path or id instead of Read later"), Flag.optional),
    output: Flag.String("output").pipe(Flag.withAlias("o"), Flag.withDescription("Where to write it. Defaults to a dated name here."), Flag.optional)
  },
  Effect.fn("aruvi.export")(function*({ format, folder, output }) {
    const fs = yield* FileSystem.FileSystem
    const aruvi = yield* Aruvi
    const fileFor = (headers: { readonly "content-disposition": string }) =>
      Option.getOrElse(output, () => suggestedName(headers) ?? `aruvi-export.${extensions[format]}`)
    let file: string
    const write = <E>(written: Effect.Effect<void, E>) => written.pipe(Effect.catch(() => fail(`Couldn't write ${file}.`)))
    if (format === "markdown" || format === "logseq") {
      const { body, headers } = yield* aruvi.call((client) => client.export.markdown({ query: format === "logseq" ? { style: "logseq" } : {} }))
      file = fileFor(headers)
      yield* write(Stream.run(body, fs.sink(file)))
    } else if (format === "epub") {
      const { body, headers } = yield* aruvi.call((client) => client.export.epub({ query: Option.match(folder, { onNone: () => ({}), onSome: (f) => ({ folder: f }) }) }))
      file = fileFor(headers)
      yield* write(fs.writeFile(file, body))
    } else {
      const { body, headers } = yield* aruvi.call((client) => format === "csv" ? client.export.csv() : client.export.bookmarks())
      file = fileFor(headers)
      yield* write(fs.writeFileString(file, body))
    }
    yield* print({ file }, () => format === "epub" ? `Saved the book to ${file}` : `Saved your library to ${file}`)
  })
).pipe(
  Command.withDescription("Download your whole library, or Read later as an e-book"),
  Command.withExamples([
    { command: "aruvi export markdown", description: "Markdown files and originals in a .tar.gz" },
    { command: "aruvi export csv", description: "A CSV that Notion imports as a database" },
    { command: "aruvi export epub --folder reading", description: "A folder as an e-book" }
  ])
)

export const activityCommands = [activity, highlights, undo, redo, exportLibrary] as const
