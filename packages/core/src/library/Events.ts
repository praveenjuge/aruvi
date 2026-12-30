import { Context, Effect, Layer, Queue, Stream } from "effect"
import type { LibraryEvent } from "@aruvi/api/domain/Item"

export class LibraryEvents extends Context.Service<LibraryEvents, {
  readonly publish: (event: LibraryEvent) => Effect.Effect<void>
  readonly version: () => number
  readonly all: Stream.Stream<LibraryEvent>
}>()("aruvi/LibraryEvents") {
  static readonly layer = Layer.effect(
    LibraryEvents,
    Effect.gen(function*() {
      // A queue, so the change that woke the library is still there once someone listens.
      const changes = yield* Queue.unbounded<LibraryEvent>()
      let version = 0
      return LibraryEvents.of({
        publish: (event) =>
          Effect.suspend(() => {
            version += 1
            return Effect.asVoid(Queue.offer(changes, event))
          }),
        version: () => version,
        all: Stream.fromQueue(changes)
      })
    })
  )
}
