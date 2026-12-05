import { Effect, Option } from "effect"
import { Argument, Command } from "effect/cli"
import { tagLines } from "./Format.ts"
import { print, reason } from "./Root.ts"
import { Aruvi } from "./Session.ts"

const tag = (description: string) => Argument.String("tag").pipe(Argument.withDescription(description))

const ls = Command.make(
  "ls",
  {},
  Effect.fn("aruvi.tags.ls")(function*() {
    const tags = yield* (yield* Aruvi).call((client) => client.tags.list())
    yield* print(tags, (all) => all.length === 0 ? "No tags yet." : tagLines(all))
  })
).pipe(Command.withAlias("list"), Command.withDescription("List your tags, with how many items have each"))

const rename = Command.make(
  "rename",
  { from: tag("The tag to rename"), to: Argument.String("new-name").pipe(Argument.withDescription("Its new name")), reason },
  Effect.fn("aruvi.tags.rename")(function*({ from, reason, to }) {
    const change = yield* (yield* Aruvi).call((client) => client.tags.rename({ payload: { from, to, reason: Option.getOrUndefined(reason) } }))
    yield* print(change, (c) => c.summary)
  })
).pipe(Command.withDescription("Rename a tag on every item. Renaming to a tag you have merges them."))

const remove = Command.make(
  "delete",
  { name: tag("The tag to delete"), reason },
  Effect.fn("aruvi.tags.delete")(function*({ name, reason }) {
    const change = yield* (yield* Aruvi).call((client) => client.tags.delete({ payload: { name, reason: Option.getOrUndefined(reason) } }))
    yield* print(change, (c) => c.summary)
  })
).pipe(Command.withDescription("Take a tag off every item"))

const keep = Command.make(
  "keep",
  { name: tag("A tag added by AI") },
  Effect.fn("aruvi.tags.keep")(function*({ name }) {
    const change = yield* (yield* Aruvi).call((client) => client.tags.promote({ payload: { name } }))
    yield* print(change, (c) => c.summary)
  })
).pipe(Command.withDescription("Make a tag added by AI one of your own tags, on every item"))

export const tags = Command.make("tags").pipe(
  Command.withDescription("List and tidy tags"),
  Command.withSubcommands([ls, rename, remove, keep])
)
