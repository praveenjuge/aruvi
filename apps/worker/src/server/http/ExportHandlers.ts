import { Api } from "@aruvi/api/Api"
import { Exporter } from "@aruvi/core/export/Export"
import { Library } from "@aruvi/core/library/Library"
import { folderPaths } from "@aruvi/api/domain/Item"
import { NotFound } from "@aruvi/api/Errors"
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
  const library = yield* Library
  return handlers
    .handle("markdown", ({ query }) =>
      Effect.gen(function*() {
        const body = yield* exporter.markdownStyled(query.style ?? "yaml")
        return HttpApiSchema.withHeaders({ body, headers: yield* download(query.style === "logseq" ? "aruvi-logseq" : "aruvi", "tar.gz") })
      }))
    .handle("csv", () =>
      Effect.gen(function*() {
        return HttpApiSchema.withHeaders({ body: yield* exporter.csv, headers: yield* download("aruvi", "csv") })
      }))
    .handle("epub", ({ query }) =>
      Effect.gen(function*() {
        const folder = query.folder === undefined ? null : yield* library.findFolder(query.folder)
        if (folder !== null && folder !== undefined && folder.query !== null) {
          return yield* new NotFound({ message: "Smart folders can't be made into a book yet. Pick a regular folder." })
        }
        const target = folder === null || folder === undefined
          ? null
          : { id: folder.id, path: folderPaths(yield* library.listFolders).get(folder.id)?.join(" / ") ?? folder.name }
        const body = yield* exporter.epub(target)
        return HttpApiSchema.withHeaders({ body, headers: yield* download(target === null ? "aruvi-read-later" : "aruvi-folder", "epub") })
      }))
    .handle("syncIndex", () => Effect.map(exporter.syncIndex, (items) => ({ items })))
    .handle("syncFiles", ({ payload }) => Effect.map(exporter.syncFiles(payload.ids), (files) => ({ files })))
    .handle("bookmarks", () =>
      Effect.gen(function*() {
        const body = yield* exporter.bookmarks
        return HttpApiSchema.withHeaders({ body, headers: yield* download("aruvi-bookmarks", "html") })
      }))
}))
