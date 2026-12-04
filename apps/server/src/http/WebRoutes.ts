import { embedded } from "@aruvi/core/Embedded"
import { Effect, Layer } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse, HttpStaticServer } from "effect/http"
import * as NodePath from "node:path"
import { fileURLToPath } from "node:url"

const devRoot = NodePath.resolve(NodePath.dirname(fileURLToPath(import.meta.url)), "../../../web/dist")

const securityHeaders = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY"
}

/** Hashed bundle files never change, so browsers may keep them forever. */
const cacheControl = (path: string) =>
  path.endsWith(".html") ? "no-cache" : "public, max-age=31536000, immutable"

/**
 * Serves the web build embedded in the binary, falling back to `index.html`
 * for app routes so the client router can take over.
 */
const embeddedRoute = (assets: ReadonlyMap<string, string>) =>
  HttpRouter.add(
    "GET",
    "/*",
    Effect.gen(function*() {
      const request = yield* HttpServerRequest.HttpServerRequest
      const url = new URL(request.url, "http://localhost")
      const direct = assets.get(url.pathname)
      const isAppRoute = NodePath.extname(url.pathname) === ""
      const path = direct ?? (isAppRoute ? assets.get("/index.html") : undefined)
      if (path === undefined) return HttpServerResponse.empty({ status: 404 })
      const file = Bun.file(path)
      const servedAs = direct === undefined ? "/index.html" : url.pathname
      return HttpServerResponse.raw(file.stream(), {
        headers: {
          "content-type": file.type,
          "cache-control": cacheControl(servedAs),
          ...securityHeaders
        }
      })
    })
  )

export const WebRoutes = Layer.suspend(() =>
  embedded.webAssets !== undefined
    ? embeddedRoute(embedded.webAssets)
    : HttpStaticServer.layer({ root: devRoot, spa: true, cacheControl: "no-cache" })
)
