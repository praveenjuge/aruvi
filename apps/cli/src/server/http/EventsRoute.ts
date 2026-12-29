import { LibraryEvent } from "@aruvi/api/domain/Item"
import { Address } from "@aruvi/core/Address"
import { LibraryEvents } from "@aruvi/core/library/Events"
import { Context, Effect, Schema, Stream } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { authenticate } from "./Authenticate.ts"

/** Turns changes into the message an open tab gets: a JSON list, so a burst of changes is one message. */
export const encodeEvents = Schema.encodeSync(Schema.fromJsonString(Schema.Array(LibraryEvent)))

/** Keeps the connection of one person's open tab, sending it every change to their library. */
const holdConnection = (userId: string) =>
  Effect.gen(function*() {
    const events = yield* LibraryEvents
    const request = yield* HttpServerRequest.HttpServerRequest
    const socket = yield* request.upgrade
    const { write } = yield* socket.writer
    const { pull } = yield* socket.reader
    const send = events.subscribe(userId).pipe(Stream.runForEach((event) => write(encodeEvents([event]))))
    // Tabs say "ping" now and then, so nothing between them and Aruvi drops a quiet connection.
    const answer = Effect.forever(Effect.flatMap(pull, () => write("pong")))
    // Either ends when the tab closes.
    yield* Effect.raceFirst(send, answer).pipe(Effect.ignore)
    return HttpServerResponse.empty()
  }).pipe(
    Effect.scoped,
    Effect.catchTag("HttpServerError", () => Effect.succeed(HttpServerResponse.text("This address is for WebSocket connections.", { status: 426, headers: { upgrade: "websocket" } })))
  )

/**
 * What happens to an open tab's connection once Aruvi knows whose it is. On
 * Cloudflare the library only says who they are, and something that can
 * sleep holds the connection.
 */
export const TabConnection = Context.Reference<(userId: string) => ReturnType<typeof holdConnection>>("aruvi/TabConnection", {
  defaultValue: () => holdConnection
})

/** Changes to the signed-in person's library, as they happen, over a WebSocket. */
export const EventsRoute = HttpRouter.add(
  "GET",
  "/api/v1/events",
  Effect.gen(function*() {
    const who = yield* authenticate
    if (who === undefined) return HttpServerResponse.text("Sign in to continue.", { status: 401 })
    const request = yield* HttpServerRequest.HttpServerRequest
    // Browsers let any site open a WebSocket, so a cookie only counts on Aruvi's own pages.
    if (who.cookie && request.headers["origin"] !== new URL((yield* Address).publicUrl).origin) {
      return HttpServerResponse.text("This request came from another site.", { status: 403 })
    }
    return yield* (yield* TabConnection)(who.user.id)
  })
)
