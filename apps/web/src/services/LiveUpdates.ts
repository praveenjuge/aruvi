import { Effect, Layer } from "effect"
import { Reactivity } from "effect/reactivity"
import { Keys } from "./ApiClient.ts"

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
      source.addEventListener("change", (event) => {
        try {
          const change = JSON.parse((event as MessageEvent<string>).data) as { kind: string; ids: ReadonlyArray<string> }
          reactivity.invalidateUnsafe([change.kind, Keys.activity, ...change.ids.map((id) => `item:${id}`)])
        } catch {
          // A malformed event changes nothing.
        }
      })
      return source
    }),
    (source) => Effect.sync(() => source.close())
  )
}))
