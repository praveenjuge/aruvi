import { embedded } from "@aruvi/core/Embedded"
import { Config, Effect, Layer } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse, HttpStaticServer } from "effect/http"
import * as NodePath from "node:path"
import { fileURLToPath } from "node:url"

const devRoot = NodePath.resolve(NodePath.dirname(fileURLToPath(import.meta.url)), "../../../web/dist")

const securityHeaders = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY"
}

/** Hashed bundle files never change, so browsers may keep them forever. The page and its manifest keep fixed names. */
const cacheControl = (path: string) =>
  path.endsWith(".html") || path.endsWith(".webmanifest") ? "no-cache" : "public, max-age=31536000, immutable"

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

/**
 * Without an embedded build, serves `apps/web/dist`, or the folder in
 * `ARUVI_WEB_DIR`. `bun run dev` points it at its own build, so production
 * builds don't replace the page a dev server is showing.
 */
export const WebRoutes = Layer.unwrap(Effect.gen(function*() {
  if (embedded.webAssets !== undefined) return embeddedRoute(embedded.webAssets)
  const root = yield* Config.String("ARUVI_WEB_DIR").pipe(Config.withDefault(devRoot))
  return HttpStaticServer.layer({ root: NodePath.resolve(root), spa: true, cacheControl: "no-cache" })
}))
