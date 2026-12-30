import { Effect, Schema } from "effect"
import { Command } from "effect/ui"
import { HtmlSubscription } from "effect/ui/html"

/** Puts the cursor in a page's search, with what's there selected. */
export class FocusSearch extends Command.Service<FocusSearch>()("aruvi/FocusSearch", { args: { id: Schema.String } }) {
  static readonly layer = this.toLayer(({ id }) =>
    Effect.sync(() => {
      const input = document.getElementById(id) as HTMLInputElement | null
      input?.focus()
      input?.select()
    })
  )
}

export const searchKey = <M>(message: M) => HtmlSubscription.shortcuts([{ key: "/", message }])
