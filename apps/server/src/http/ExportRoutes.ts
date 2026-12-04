import { Exporter } from "@aruvi/core/export/Export"
import { Effect, Layer } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { authenticate } from "./Authenticate.ts"

const day = () => new Date().toISOString().slice(0, 10)

/** Downloads of a whole library: Markdown with originals, or a browser bookmarks file. */
export const ExportRoutes = Layer.mergeAll(
  HttpRouter.add(
    "GET",
    "/api/v1/export/markdown",
    Effect.gen(function*() {
      const who = yield* authenticate
      if (who === undefined) return HttpServerResponse.text("Sign in to continue.", { status: 401 })
      const stream = yield* (yield* Exporter).markdown(who.user.id)
      return HttpServerResponse.raw(stream, {
        headers: {
          "content-type": "application/gzip",
          "content-disposition": `attachment; filename="aruvi-${day()}.tar.gz"`,
          "cache-control": "no-store",
          "x-content-type-options": "nosniff"
        }
      })
    })
  ),
  HttpRouter.add(
    "GET",
    "/api/v1/export/bookmarks",
    Effect.gen(function*() {
      const who = yield* authenticate
      if (who === undefined) return HttpServerResponse.text("Sign in to continue.", { status: 401 })
      const html = yield* (yield* Exporter).bookmarks(who.user.id)
      return HttpServerResponse.text(html, {
        contentType: "text/html; charset=utf-8",
        headers: {
          "content-disposition": `attachment; filename="aruvi-bookmarks-${day()}.html"`,
          "cache-control": "no-store",
          "x-content-type-options": "nosniff"
        }
      })
    })
  )
)
