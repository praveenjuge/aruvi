import { Console, Effect } from "effect"
import { Command, Flag } from "effect/cli"

/** The `aruvi` command. Every subcommand takes `--json`. */
export const aruvi = Command.make("aruvi").pipe(
  Command.withSharedFlags({
    json: Flag.Boolean("json").pipe(
      Flag.withDescription("Print JSON instead of text, for scripts"),
      Flag.withDefault(false),
      Flag.withoutNegation
    )
  }),
  Command.withDescription(
    "Aruvi is a bookmarking app you share with your AI agents. Run `aruvi serve` to start a server, or `aruvi login <url>` to use one from here."
  )
)

/** Prints `value` as JSON with `--json`, otherwise as the text `describe` gives. */
export const print = <A>(value: A, describe: (value: A) => string) =>
  Effect.flatMap(aruvi, ({ json }) => Console.log(json ? JSON.stringify(value, null, 2) : describe(value)))
