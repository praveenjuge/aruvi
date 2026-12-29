import { Effect } from "effect"
import { HttpEffect, type HttpServerRequest, type HttpServerResponse } from "effect/http"

/**
 * `FakeServer.ts` for Cloudflare's runtime, where nothing can listen on a port.
 * Requests to the fake address are answered in place of `fetch`.
 */
const servers = new Map<string, (request: Request) => Promise<Response>>()
const realFetch = globalThis.fetch
globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input as RequestInfo, init)
  const server = servers.get(new URL(request.url).origin)
  return server === undefined ? realFetch(request) : server(request)
}) as typeof globalThis.fetch

let port = 50_000

export const fakeServer = <E>(handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, HttpServerRequest.HttpServerRequest>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const url = `http://127.0.0.1:${++port}`
      const answer = HttpEffect.toWebHandler(handler)
      servers.set(url, async (request) => {
        const response = await answer(request)
        // `fetch` follows redirects unless asked not to, as the real one does.
        const next = response.headers.get("location")
        return next !== null && request.redirect === "follow" ? globalThis.fetch(new URL(next, request.url)) : response
      })
      return url
    }),
    (url) => Effect.sync(() => servers.delete(url))
  )
