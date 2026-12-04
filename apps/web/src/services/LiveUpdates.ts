import { LibraryEvent } from "@aruvi/core/domain/Item"
import { Effect, Layer, Option, Schema } from "effect"
import { Reactivity } from "effect/reactivity"
import { Keys } from "./ApiClient.ts"

const decodeChange = Schema.decodeUnknownOption(Schema.fromJsonString(LibraryEvent))

/**
 * Listens to the server's change stream and refreshes the views that show
 * what changed, so edits by agents and other tabs appear on their own. After
 * a reconnect everything refreshes, since changes may have been missed.
 */
export const LiveUpdates = Layer.effectDiscard(Effect.gen(function*() {
  const reactivity = yield* Reactivity.Reactivity
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      let opened = false
      const source = new EventSource("/api/v1/events")
      source.addEventListener("open", () => {
        if (opened) reactivity.invalidateUnsafe([Keys.items, Keys.folders, Keys.tags, Keys.activity])
        opened = true
      })
      // A malformed event changes nothing.
      source.addEventListener("change", (event) =>
        Option.map(decodeChange((event as MessageEvent<string>).data), (change) =>
          reactivity.invalidateUnsafe([change.kind, Keys.activity, ...change.ids.map((id) => `item:${id}`)])))
      return source
    }),
    (source) => Effect.sync(() => source.close())
  )
}))
