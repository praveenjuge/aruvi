import { Context, Effect, Layer, Queue, Stream } from "effect"
import type { LibraryEvent } from "@aruvi/api/domain/Item"

interface Envelope {
  readonly userId: string
  readonly event: LibraryEvent
}

/** Pushes library changes to the owner's open tabs. */
export class LibraryEvents extends Context.Service<LibraryEvents, {
  readonly publish: (userId: string, event: LibraryEvent) => Effect.Effect<void>
  /** Goes up with each change to a library, so what was worked out from it can be thrown away. */
  readonly version: (userId: string) => number
  /** Every change since the library opened, for the one thing that passes them on. */
  readonly all: Stream.Stream<Envelope>
}>()("aruvi/LibraryEvents") {
  static readonly layer = Layer.effect(
    LibraryEvents,
    Effect.gen(function*() {
      // A queue, so the change that woke the library is still there once someone listens.
      const changes = yield* Queue.unbounded<Envelope>()
      const versions = new Map<string, number>()
      const version = (userId: string) => versions.get(userId) ?? 0
      return LibraryEvents.of({
        publish: (userId, event) =>
          Effect.suspend(() => {
            versions.set(userId, version(userId) + 1)
            return Effect.asVoid(Queue.offer(changes, { userId, event }))
          }),
        version,
        all: Stream.fromQueue(changes)
      })
    })
  )
}
