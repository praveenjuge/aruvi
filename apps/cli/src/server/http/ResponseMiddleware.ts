import { AppConfig } from "@aruvi/core/AppConfig"
import { Effect } from "effect"
import { HttpMiddleware, HttpPlatform, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"

/**
 * Compresses responses the browser can take compressed. Event streams are
 * left alone so each event arrives at once, and sign-in responses so a
 * secret in them can't be guessed from their size.
 */
const compress = HttpMiddleware.compression({
  compressible: (contentType) =>
    !contentType.startsWith("text/event-stream") &&
    (contentType.startsWith("text/") || contentType.startsWith("application/json") || contentType.includes("javascript") ||
      contentType.startsWith("image/svg+xml") || contentType.endsWith("+json"))
})

export const Compression = HttpRouter.middleware(
  Effect.gen(function*() {
    const platform = yield* HttpPlatform.HttpPlatform
    return (app) =>
      Effect.gen(function*() {
        const request = yield* HttpServerRequest.HttpServerRequest
        if (request.url.startsWith("/api/auth/")) return yield* app
        return yield* compress(app).pipe(Effect.provideService(HttpPlatform.HttpPlatform, platform))
      })
  }),
  { global: true }
)

/** A 53-bit hash of the body, quick enough to run on every response. */
const hash = (bytes: Uint8Array) => {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i]!
    h1 = Math.imul(h1 ^ byte, 2654435761)
    h2 = Math.imul(h2 ^ byte, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

const matches = (ifNoneMatch: string | undefined, etag: string) =>
  ifNoneMatch !== undefined && ifNoneMatch.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag.replace(/^W\//, ""))

/**
 * Tags API reads with an ETag from their body, so the browser can ask
 * "has this changed?" and get an empty 304 back when it hasn't. The browser
 * still asks every time: nothing is used from its cache without checking.
 */
export const ApiEtags = HttpRouter.middleware(
  (app) =>
    Effect.gen(function*() {
      const request = yield* HttpServerRequest.HttpServerRequest
      const response = yield* app
      if (request.method !== "GET" || !request.url.startsWith("/api/v1/")) return response
      if (response.status !== 200 || response.body._tag !== "Uint8Array" || response.headers["cache-control"] !== undefined) {
        return response
      }
      const etag = `W/"${hash(response.body.body)}"`
      const headers = { etag, "cache-control": "private, no-cache" }
      return matches(request.headers["if-none-match"], etag)
        ? HttpServerResponse.empty({ status: 304, headers })
        : HttpServerResponse.setHeaders(response, headers)
    }),
  { global: true }
)

/**
 * Headers every response carries unless its route set its own, such as the
 * stricter policy on uploaded files. Over HTTPS, browsers are also told to
 * never use plain HTTP for this site again.
 */
export const SecurityHeaders = HttpRouter.middleware(
  Effect.gen(function*() {
    const config = yield* AppConfig
    const headers: Record<string, string> = {
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      "x-frame-options": "DENY",
      "cross-origin-opener-policy": "same-origin",
      "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
      ...(config.publicUrl.startsWith("https://") ? { "strict-transport-security": "max-age=31536000" } : {})
    }
    return (app) =>
      Effect.map(app, (response) => {
        const missing = Object.entries(headers).filter(([name]) => response.headers[name] === undefined)
        return missing.length === 0 ? response : HttpServerResponse.setHeaders(response, Object.fromEntries(missing))
      })
  }),
  { global: true }
)

/** Browser extensions call Aruvi from their own origin, with a token and never a cookie. */
const extensionOrigin = /^(chrome-extension|moz-extension):\/\/[a-z0-9-]+$/i

/** What the browser extension calls: signing in through the device flow, and the REST API. */
const extensionPaths = ["/api/v1/", "/api/auth/device/code", "/api/auth/oauth2/token", "/api/auth/oauth2/revoke"]

const extensionCors = HttpMiddleware.cors({
  allowedOrigins: (origin) => extensionOrigin.test(origin),
  allowedMethods: ["GET", "POST", "PATCH", "DELETE"],
  allowedHeaders: ["authorization", "content-type"],
  maxAge: 600
})

/**
 * Lets the browser extension read Aruvi's answers. Only extension origins
 * and only the paths it uses; no credentials, so a cookie never rides along
 * and a token is the only way in.
 */
export const ExtensionCors = HttpRouter.middleware(
  (app) =>
    Effect.gen(function*() {
      const request = yield* HttpServerRequest.HttpServerRequest
      const origin = request.headers["origin"]
      if (origin === undefined || !extensionOrigin.test(origin) || !extensionPaths.some((path) => request.url.startsWith(path))) {
        return yield* app
      }
      return yield* extensionCors(app)
    }),
  { global: true }
)
