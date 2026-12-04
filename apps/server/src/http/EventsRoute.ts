import { LibraryEvent } from "@aruvi/core/domain/Item"
import { LibraryEvents } from "@aruvi/core/library/Events"
import { Duration, Effect, Schedule, Schema, Stream } from "effect"
import { Sse } from "effect/encoding"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { authenticate } from "./Authenticate.ts"

const encoder = new TextEncoder()
const encodeEvent = Schema.encodeSync(Schema.fromJsonString(LibraryEvent))
const opening = encoder.encode(`${Sse.encoder.write(new Sse.Retry({ duration: Duration.seconds(3), lastEventId: undefined }))}: connected\n\n`)

/**
 * Server-sent events for the signed-in user's library: one `change` event per
 * change, and a comment every 25 seconds so proxies keep the stream open.
 */
export const EventsRoute = HttpRouter.add(
  "GET",
  "/api/v1/events",
  Effect.gen(function*() {
    const events = yield* LibraryEvents
    const who = yield* authenticate
    if (who === undefined) return HttpServerResponse.text("Sign in to continue.", { status: 401 })
    const changes = events.subscribe(who.user.id).pipe(
      Stream.map((event) => encoder.encode(Sse.encoder.write({ _tag: "Event", event: "change", id: undefined, data: encodeEvent(event) })))
    )
    const keepAlive = Stream.fromSchedule(Schedule.spaced("25 seconds")).pipe(Stream.map(() => encoder.encode(": keep-alive\n\n")))
    return HttpServerResponse.stream(Stream.concat(Stream.make(opening), Stream.merge(changes, keepAlive)), {
      contentType: "text/event-stream",
      headers: { "cache-control": "no-cache", "x-accel-buffering": "no" }
    })
  })
)
