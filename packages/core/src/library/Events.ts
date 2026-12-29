import { Context, Effect, Layer, PubSub, Stream } from "effect"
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
  /** Every change to every library, for whatever passes them on. */
  readonly all: Stream.Stream<Envelope>
}>()("aruvi/LibraryEvents") {
  static readonly layer = Layer.effect(
    LibraryEvents,
    Effect.gen(function*() {
      const pubsub = yield* PubSub.unbounded<Envelope>()
      const versions = new Map<string, number>()
      const version = (userId: string) => versions.get(userId) ?? 0
      return LibraryEvents.of({
        publish: (userId, event) =>
          Effect.suspend(() => {
            versions.set(userId, version(userId) + 1)
            return Effect.asVoid(PubSub.publish(pubsub, { userId, event }))
          }),
        version,
        all: Stream.fromPubSub(pubsub)
      })
    })
  )
}
