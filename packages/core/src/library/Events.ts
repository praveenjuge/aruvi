import { Context, Effect, Layer, PubSub, Stream } from "effect"
import type { LibraryEvent } from "@aruvi/api/domain/Item"

interface Envelope {
  readonly userId: string
  readonly event: LibraryEvent
}

/** Pushes library changes to the owner's open tabs. */
export class LibraryEvents extends Context.Service<LibraryEvents, {
  readonly publish: (userId: string, event: LibraryEvent) => Effect.Effect<void>
  /** Every change to every library, for whatever passes them on. */
  readonly all: Stream.Stream<Envelope>
  readonly subscribe: (userId: string) => Stream.Stream<LibraryEvent>
}>()("aruvi/LibraryEvents") {
  static readonly layer = Layer.effect(
    LibraryEvents,
    Effect.gen(function*() {
      const pubsub = yield* PubSub.unbounded<Envelope>()
      return LibraryEvents.of({
        publish: (userId, event) => PubSub.publish(pubsub, { userId, event }).pipe(Effect.asVoid),
        all: Stream.fromPubSub(pubsub),
        subscribe: (userId) =>
          Stream.fromPubSub(pubsub).pipe(
            Stream.filter((envelope) => envelope.userId === userId),
            Stream.map((envelope) => envelope.event)
          )
      })
    })
  )
}
