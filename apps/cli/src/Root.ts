import { Console, Effect, Stdio } from "effect"
import { Argument, CliError, Command, Flag, Prompt } from "effect/cli"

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

/** Stops a command with one plain line about what was asked, and exit code 1. */
export const fail = (message: string) => Effect.fail(new CliError.UserError({ cause: message, userMessage: message }))

export const reason = Flag.String("reason").pipe(
  Flag.withDescription("Why you're making this change. It shows in your activity log."),
  Flag.optional
)

export const ids = Argument.String("id").pipe(
  Argument.withDescription("Item ids, short or full, as `aruvi search` shows them"),
  Argument.variadic({ min: 1 })
)

/** A `--folder` flag, which takes a path such as `work/design` or an id. */
export const folder = (description: string) => Flag.String("folder").pipe(Flag.withDescription(description), Flag.optional)

/** A flag that may be given several times, such as `--tag a --tag b`. */
export const repeated = (name: string, description: string) =>
  Flag.String(name).pipe(Flag.withDescription(description), Flag.atLeast(0))

export const yes = Flag.Boolean("yes").pipe(
  Flag.withAlias("y"),
  Flag.withDescription("Don't ask first"),
  Flag.withDefault(false),
  Flag.withoutNegation
)

/** Asks before something that can't be undone. `--yes` skips the question; without a terminal, it's required. */
export const confirm = Effect.fnUntraced(function*(yes: boolean, message: string) {
  if (yes) return true
  const stdio = yield* Stdio.Stdio
  if (!(yield* stdio.stdinIsTerminal)) return yield* fail("This can't be undone. Add --yes to go ahead.")
  return yield* Prompt.run(Prompt.Confirm({ message, initial: false }))
})
