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

const undo = Command.make(
  "undo",
  {
    id: Argument.String("id").pipe(
      Argument.withDescription("The change to undo, as `aruvi activity` shows it. Leave it out to undo the latest change."),
      Argument.optional
    )
  },
  Effect.fn("aruvi.undo")(function*({ id }) {
    const aruvi = yield* Aruvi
    let target = Option.getOrUndefined(id)
    if (target === undefined) {
      const { entries: [latest] } = yield* aruvi.call((client) => client.activity.list({ query: { limit: 1 } }))
      if (latest === undefined) return yield* fail("There's nothing to undo yet.")
      if (!latest.canUndo || latest.undoneAt !== null) {
        return yield* fail("Your latest change can't be undone. Pick one from `aruvi activity`.")
      }
      target = latest.id
    }
    const change = yield* aruvi.call((client) => client.activity.undo({ params: { id: target } }))
    yield* print(change, (c) => c.summary)
  })
).pipe(Command.withDescription("Undo a change. The change stays in the log, marked undone."))

const suggestedName = (headers: { readonly "content-disposition": string }) =>
  /filename="([^"]+)"/.exec(headers["content-disposition"])?.[1]

const exportLibrary = Command.make(
  "export",
  {
    format: Argument.Literals("format", ["markdown", "bookmarks"]).pipe(
      Argument.withDescription("markdown: a .tar.gz of Markdown files and originals. bookmarks: an HTML file any browser imports.")
    ),
    output: Flag.String("output").pipe(Flag.withAlias("o"), Flag.withDescription("Where to write it. Defaults to a dated name here."), Flag.optional)
  },
  Effect.fn("aruvi.export")(function*({ format, output }) {
    const fs = yield* FileSystem.FileSystem
    const aruvi = yield* Aruvi
    const fileFor = (headers: { readonly "content-disposition": string }) =>
      Option.getOrElse(output, () => suggestedName(headers) ?? `aruvi-export.${format === "markdown" ? "tar.gz" : "html"}`)
    let file: string
    if (format === "markdown") {
      const { body, headers } = yield* aruvi.call((client) => client.export.markdown())
      file = fileFor(headers)
      yield* Stream.run(body, fs.sink(file)).pipe(Effect.catch(() => fail(`Couldn't write ${file}.`)))
    } else {
      const { body, headers } = yield* aruvi.call((client) => client.export.bookmarks())
      file = fileFor(headers)
      yield* fs.writeFileString(file, body).pipe(Effect.catch(() => fail(`Couldn't write ${file}.`)))
    }
    yield* print({ file }, () => `Saved your library to ${file}`)
  })
).pipe(Command.withDescription("Download your whole library"))

export const activityCommands = [activity, undo, exportLibrary] as const
