import { Api } from "@aruvi/api/Api"
import { CurrentUser } from "@aruvi/api/Authorization"
import { Exporter } from "@aruvi/core/export/Export"
import { DateTime, Effect } from "effect"
import { HttpApiBuilder, HttpApiSchema } from "effect/http-api"

const download = (name: string, extension: string) =>
  Effect.map(DateTime.now, (now) => ({
    "content-disposition": `attachment; filename="${name}-${DateTime.formatIsoDate(now)}.${extension}"`,
    "cache-control": "no-store"
  }))

/** Downloads of a whole library: Markdown with originals, or a browser bookmarks file. */
export const ExportHandlers = HttpApiBuilder.group(Api, "export", Effect.fn(function*(handlers) {
  const exporter = yield* Exporter
  return handlers
    .handle("markdown", () =>
      Effect.gen(function*() {
        const { user } = yield* CurrentUser
        const body = yield* exporter.markdown(user.id)
        return HttpApiSchema.withHeaders({ body, headers: yield* download("aruvi", "tar.gz") })
      }))
    .handle("bookmarks", () =>
      Effect.gen(function*() {
        const { user } = yield* CurrentUser
        const body = yield* exporter.bookmarks(user.id)
        return HttpApiSchema.withHeaders({ body, headers: yield* download("aruvi-bookmarks", "html") })
      }))
}))
