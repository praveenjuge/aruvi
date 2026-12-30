import { Address } from "@aruvi/core/Address"
import { Effect } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { TAB_OWNER } from "../../Tabs.ts"
import { Who } from "./Who.ts"

/**
 * Changes to the signed-in person's library, as they happen, over a WebSocket.
 * This only says whose tab is asking: the Worker then hands the connection to
 * `Tabs`, which can sleep while holding it.
 */
export const EventsRoute = HttpRouter.add(
  "GET",
  "/api/v1/events",
  Effect.gen(function*() {
    const who = yield* (yield* Who).ask
    if (who === undefined) return HttpServerResponse.text("Sign in to continue.", { status: 401 })
    const request = yield* HttpServerRequest.HttpServerRequest
    // Browsers let any site open a WebSocket, so a cookie only counts on Aruvi's own pages.
    if (who.cookie && request.headers["origin"] !== new URL((yield* Address).publicUrl).origin) {
      return HttpServerResponse.text("This request came from another site.", { status: 403 })
    }
    return HttpServerResponse.empty({ headers: { [TAB_OWNER]: who.user.id } })
  })
)
