import { Context, Effect, Layer } from "effect"
import { HttpServer, type HttpServerRequest, type HttpServerResponse } from "effect/http"
import { HttpServerLive } from "../src/Platform.ts"

/**
 * A local web server for one test that answers every request with `handler`.
 * Gives its base URL, such as `http://127.0.0.1:54321`, and stops with the scope.
 */
export const fakeServer = <E>(handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, HttpServerRequest.HttpServerRequest>) =>
  Effect.gen(function*() {
    const context = yield* Layer.build(HttpServerLive({ port: 0, hostname: "127.0.0.1" }))
    const server = Context.get(context, HttpServer.HttpServer)
    yield* server.serve(handler)
    return HttpServer.formatAddress(server.address)
  })
