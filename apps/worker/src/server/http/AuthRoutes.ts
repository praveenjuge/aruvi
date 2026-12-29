import { Effect, Layer } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { Auth } from "../Auth.ts"

/** The header Better Auth reads the client address from. Set here only. */
export const clientIpHeader = "x-aruvi-client-ip"

/** Hands `/api/auth/*` to Better Auth as a standard Fetch request. */
const toBetterAuth = Effect.gen(function*() {
  const auth = yield* Auth
  const request = yield* HttpServerRequest.HttpServerRequest
  const webRequest = yield* HttpServerRequest.toWeb(request)
  // A copy, since Cloudflare doesn't let a request's own headers change.
  const headers = new Headers(webRequest.headers)
  headers.delete(clientIpHeader)
  // The Worker puts the address Cloudflare saw here, over anything a client sent.
  const ip = request.headers["x-forwarded-for"]
  if (ip !== undefined) headers.set(clientIpHeader, ip)
  const response = yield* auth.handler(new Request(webRequest, { headers }))
  return HttpServerResponse.fromWeb(response)
})

/** Better Auth's routes, and the OAuth discovery documents it serves at the root. */
export const AuthRoutes = Layer.mergeAll(
  HttpRouter.add("*", "/api/auth/*", toBetterAuth),
  HttpRouter.add("*", "/.well-known/*", toBetterAuth)
)
