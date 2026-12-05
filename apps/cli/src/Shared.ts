import { Effect, Stdio } from "effect"
import { Argument, Flag, Prompt } from "effect/cli"
import { fail } from "./Session.ts"

export const reason = Flag.String("reason").pipe(
  Flag.withDescription("Why you're making this change. It shows in your activity log."),
  Flag.optional
)

export const ids = Argument.String("id").pipe(
  Argument.withDescription("Item ids, short or full, as `aruvi search` shows them"),
  Argument.variadic({ min: 1 })
)

export const folder = (description: string) => Flag.String("folder").pipe(Flag.withDescription(description), Flag.optional)

/** A flag that may be given several times, such as `--tag a --tag b`. */
export const repeated = (name: string, description: string) =>
  Flag.String(name).pipe(Flag.withDescription(description), Flag.atLeast(0))

/** Asks before something that can't be undone. `--yes` skips the question; without a terminal, it's required. */
export const confirm = Effect.fnUntraced(function*(yes: boolean, message: string) {
  if (yes) return true
  const stdio = yield* Stdio.Stdio
  if (!(yield* stdio.stdinIsTerminal)) return yield* fail("This can't be undone. Add --yes to go ahead.")
  return yield* Prompt.run(Prompt.Confirm({ message, initial: false }))
})

export const yes = Flag.Boolean("yes").pipe(
  Flag.withAlias("y"),
  Flag.withDescription("Don't ask first"),
  Flag.withDefault(false),
  Flag.withoutNegation
)
