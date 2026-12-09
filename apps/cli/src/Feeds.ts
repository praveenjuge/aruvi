import type { Feed } from "@aruvi/api/domain/Feed"
import { Effect, Option } from "effect"
import { Argument, Command, Flag } from "effect/cli"
import { Refused } from "./Errors.ts"
import { shortId } from "./Format.ts"
import { confirm, folder, print, yes } from "./Root.ts"
import { Aruvi } from "./Session.ts"

const feedLines = (feeds: ReadonlyArray<Feed>) =>
  feeds.map((feed) =>
    `${shortId(feed.id)}  ${feed.title}  ${feed.url}  (${feed.saved} saved${feed.lastError === null ? "" : `, last check failed: ${feed.lastError}`})`
  ).join("\n")

/** A feed by its id or the last 8 characters of it, as `aruvi feeds` shows them. */
const findFeed = Effect.fnUntraced(function*(ref: string) {
  const feeds = yield* (yield* Aruvi).call((client) => client.feeds.list())
  const found = feeds.filter((feed) => feed.id === ref || feed.id.endsWith(ref.toLowerCase()))
  if (found.length !== 1) return yield* new Refused({ reason: found.length === 0 ? `No feed matches ${ref}.` : `More than one feed matches ${ref}. Use the full id.` })
  return found[0]!
})

const idArg = Argument.String("feed").pipe(Argument.withDescription("The feed's id, as aruvi feeds ls shows it"))

const saved = (count: number) => count === 0 ? "nothing new" : count === 1 ? "1 link" : `${count} links`

const ls = Command.make(
  "ls",
  {},
  Effect.fn("aruvi.feeds.ls")(function*() {
    const feeds = yield* (yield* Aruvi).call((client) => client.feeds.list())
    yield* print(feeds, (all) => all.length === 0 ? "You don't follow any feeds yet." : feedLines(all))
  })
).pipe(Command.withAlias("list"), Command.withDescription("List the feeds you follow"))

const add = Command.make(
  "add",
  {
    url: Argument.String("url").pipe(Argument.withDescription("A feed's address, or a site that links to its feed")),
    folder: folder("Save new entries in this folder, such as news/tech"),
    later: Flag.Boolean("later").pipe(Flag.withDescription("Put new entries in Read later"), Flag.withDefault(false))
  },
  Effect.fn("aruvi.feeds.add")(function*(input) {
    const result = yield* (yield* Aruvi).call((client) =>
      client.feeds.create({
        payload: {
          url: input.url,
          ...(Option.isSome(input.folder) ? { folder: input.folder.value } : {}),
          ...(input.later ? { readLater: true } : {})
        }
      })
    )
    yield* print(result, ({ feed, saved: count }) => `Following ${feed.title}. Saved ${saved(count)} for now; new entries come in every hour.`)
  })
).pipe(Command.withDescription("Follow a feed and save its new entries"))

const check = Command.make(
  "check",
  { id: idArg },
  Effect.fn("aruvi.feeds.check")(function*({ id }) {
    const feed = yield* findFeed(id)
    const result = yield* (yield* Aruvi).call((client) => client.feeds.check({ params: { id: feed.id } }))
    yield* print(result, ({ feed: after, saved: count }) =>
      after.lastError === null ? `Checked ${after.title}: ${saved(count)}.` : `Couldn't check ${after.title}: ${after.lastError}`)
  })
).pipe(Command.withDescription("Check a feed now"))

const remove = Command.make(
  "delete",
  { id: idArg, yes },
  Effect.fn("aruvi.feeds.delete")(function*({ id, yes }) {
    const feed = yield* findFeed(id)
    if (!(yield* confirm(yes, `Stop following ${feed.title}? Links saved from it stay.`))) return
    yield* (yield* Aruvi).call((client) => client.feeds.delete({ params: { id: feed.id } }))
    yield* print({ deleted: feed.id }, () => `Stopped following ${feed.title}.`)
  })
).pipe(Command.withAlias("rm"), Command.withDescription("Stop following a feed"))

export const feeds = Command.make("feeds").pipe(
  Command.withDescription("Feeds whose new entries are saved to your library"),
  Command.withSubcommands([ls, add, check, remove])
)
