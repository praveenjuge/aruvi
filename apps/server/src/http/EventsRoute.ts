import { LibraryEvents } from "@aruvi/core/library/Events"
import { Effect, Schedule, Stream } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { authenticate } from "./Authenticate.ts"

const encoder = new TextEncoder()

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
      Stream.map((event) => encoder.encode(`event: change\ndata: ${JSON.stringify(event)}\n\n`))
    )
    const keepAlive = Stream.fromSchedule(Schedule.spaced("25 seconds")).pipe(Stream.map(() => encoder.encode(": keep-alive\n\n")))
    const opening = Stream.make(encoder.encode("retry: 3000\n: connected\n\n"))
    return HttpServerResponse.stream(Stream.concat(opening, Stream.merge(changes, keepAlive)), {
      contentType: "text/event-stream",
      headers: { "cache-control": "no-cache", "x-accel-buffering": "no" }
    })
  })
)
