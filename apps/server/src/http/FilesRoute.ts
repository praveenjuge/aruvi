import { Files } from "@aruvi/core/files/Files"
import { Effect } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { authenticate } from "./Authenticate.ts"

/**
 * Serves an image or PDF to its owner. Files are sandboxed so an uploaded
 * SVG or PDF can't run scripts on Aruvi's origin.
 */
export const FilesRoute = HttpRouter.add(
  "GET",
  "/api/v1/files/:id",
  Effect.gen(function*() {
    const files = yield* Files
    const who = yield* authenticate
    if (who === undefined) return HttpServerResponse.text("Sign in to continue.", { status: 401 })
    const { id } = yield* HttpRouter.params
    const file = yield* files.read(who.user.id, id ?? "").pipe(Effect.option)
    if (file._tag === "None") return HttpServerResponse.text("That file isn't in your library.", { status: 404 })
    const { blob, mimeType, name } = file.value
    const filename = (name ?? `file`).replace(/[^\w.\- ]+/g, "_")
    return HttpServerResponse.raw(blob.stream(), {
      headers: {
        "content-type": mimeType,
        "content-length": String(blob.size),
        "content-disposition": `inline; filename="${filename}"`,
        "content-security-policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
        "x-content-type-options": "nosniff",
        "cross-origin-resource-policy": "same-origin",
        "cache-control": "private, max-age=31536000, immutable"
      }
    })
  })
)
