import { folderPaths } from "@aruvi/api/domain/Item"
import { Address } from "@aruvi/core/Address"
import { Exporter } from "@aruvi/core/export/Export"
import { Library } from "@aruvi/core/library/Library"
import { Effect, Layer } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { Owner } from "@aruvi/core/Owner"

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]!)

const EPUB = "application/epub+zip"
const CATALOG = "application/atom+xml;profile=opds-catalog;kind=acquisition"

const book = (body: Uint8Array, name: string) =>
  HttpServerResponse.uint8Array(body, {
    contentType: EPUB,
    headers: { "content-disposition": `attachment; filename="${name}.epub"`, "cache-control": "no-store" }
  })

/**
 * An OPDS catalog at `/opds`, so e-reader apps (KOReader, Thorium, Moon+)
 * can download Read later and each folder as an EPUB.
 */
export const OpdsRoute = Layer.unwrap(Effect.gen(function*() {
  const address = yield* Address
  // Only someone the accounts let in gets here.
  const { userId } = yield* Owner
  return Layer.mergeAll(
    HttpRouter.add(
      "GET",
      "/opds",
      Effect.gen(function*() {
        const library = yield* Library
        const folders = (yield* library.listFolders(userId)).filter((folder) => folder.query === null)
        const paths = folderPaths(folders)
        const updated = new Date().toISOString()
        const entry = (id: string, title: string, href: string, summary: string) =>
          `<entry><title>${escape(title)}</title><id>urn:aruvi:${escape(id)}</id><updated>${updated}</updated><content type="text">${escape(summary)}</content><link rel="http://opds-spec.org/acquisition" href="${escape(href)}" type="${EPUB}"/></entry>`
        const xml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opds="http://opds-spec.org/2010/catalog">
<id>urn:aruvi:opds:${escape(userId)}</id>
<title>Aruvi</title>
<updated>${updated}</updated>
<author><name>Aruvi</name></author>
<link rel="self" href="${escape(address.publicUrl)}/opds" type="${CATALOG}"/>
<link rel="start" href="${escape(address.publicUrl)}/opds" type="${CATALOG}"/>
${entry("read-later", "Read later", `${address.publicUrl}/opds/read-later.epub`, "Your Read later list as a book.")}
${folders.map((folder) => entry(`folder:${folder.id}`, paths.get(folder.id)?.join(" / ") ?? folder.name, `${address.publicUrl}/opds/folders/${encodeURIComponent(folder.id)}.epub`, folder.itemCount === 1 ? "1 item" : `${folder.itemCount} items`)).join("\n")}
</feed>`
        return HttpServerResponse.text(xml, { contentType: `${CATALOG};charset=utf-8`, headers: { "cache-control": "no-store" } })
      })
    ),
    HttpRouter.add(
      "GET",
      "/opds/read-later.epub",
      Effect.gen(function*() {
        return book(yield* (yield* Exporter).epub(userId, null), "aruvi-read-later")
      })
    ),
    HttpRouter.add(
      "GET",
      "/opds/folders/:file",
      Effect.gen(function*() {
        const { file } = yield* HttpRouter.params
        const id = (file ?? "").replace(/\.epub$/, "")
        const folders = yield* (yield* Library).listFolders(userId)
        const folder = folders.find((candidate) => candidate.id === id && candidate.query === null)
        if (folder === undefined) return HttpServerResponse.text("No folder here.", { status: 404 })
        const path = folderPaths(folders).get(folder.id)?.join(" / ") ?? folder.name
        return book(yield* (yield* Exporter).epub(userId, { id: folder.id, path }), "aruvi-folder")
      })
    )
  )
}))
