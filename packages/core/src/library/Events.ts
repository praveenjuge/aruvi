import { Context, Effect, Layer, Queue, Stream } from "effect"
import type { LibraryEvent } from "@aruvi/api/domain/Item"

/** Pushes the library's changes to its person's open tabs. */
export class LibraryEvents extends Context.Service<LibraryEvents, {
  readonly publish: (event: LibraryEvent) => Effect.Effect<void>
  /** Goes up with each change, so what was worked out from the library can be thrown away. */
  readonly version: () => number
  /** Every change since the library opened, for the one thing that passes them on. */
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
