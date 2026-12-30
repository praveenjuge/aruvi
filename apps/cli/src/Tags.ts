import { Effect, Option } from "effect"
import { Argument, Command, Flag } from "effect/cli"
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
    const change = yield* (yield* Aruvi).call((client) => client.tags.merge({ payload: { tags: [from], into: to, reason: Option.getOrUndefined(reason) } }))
    yield* print(change, (c) => c.summary)
  })
).pipe(Command.withDescription("Rename a tag on every item. Renaming to a tag you have merges them."))

const remove = Command.make(
  "delete",
  { name: tag("The tag to delete"), reason },
  Effect.fn("aruvi.tags.delete")(function*({ name, reason }) {
    const change = yield* (yield* Aruvi).call((client) => client.tags.delete({ payload: { names: [name], reason: Option.getOrUndefined(reason) } }))
    yield* print(change, (c) => c.summary)
  })
).pipe(Command.withDescription("Take a tag off every item"))

const merge = Command.make(
  "merge",
  {
    tags: Argument.String("tag").pipe(Argument.withDescription("The tags to merge"), Argument.atLeast(1)),
    into: Flag.String("into").pipe(Flag.withDescription("The tag they become")),
    reason
  },
  Effect.fn("aruvi.tags.merge")(function*({ into, reason, tags }) {
    const change = yield* (yield* Aruvi).call((client) => client.tags.merge({ payload: { tags, into, reason: Option.getOrUndefined(reason) } }))
    yield* print(change, (c) => c.summary)
  })
).pipe(Command.withDescription("Merge several tags into one, on every item"))

const tidy = Command.make(
  "tidy",
  {},
  Effect.fn("aruvi.tags.tidy")(function*() {
    const cleanup = yield* (yield* Aruvi).call((client) => client.tags.cleanup())
    yield* print(cleanup, ({ rare, similar }) =>
      [
        ...(similar.length === 0 ? [] : ["Look alike:", ...similar.map((group) => `  ${group.map((tag) => tag.name).join(", ")}`)]),
        ...(rare.length === 0 ? [] : ["Used once:", `  ${rare.map((tag) => tag.name).join(", ")}`])
      ].join("\n") || "Your tags are tidy.")
  })
).pipe(Command.withDescription("Find tags that look alike and tags on just one item"))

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
  Command.withSubcommands([ls, tidy, rename, merge, remove, keep])
)
