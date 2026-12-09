import { folderPaths } from "@aruvi/api/domain/Item"
import { ApiTokens, TOKEN_PREFIX } from "@aruvi/core/account/ApiTokens"
import { AppConfig } from "@aruvi/core/AppConfig"
import { Exporter } from "@aruvi/core/export/Export"
import { Library } from "@aruvi/core/library/Library"
import { Effect, Layer, Result } from "effect"
import { Base64 } from "effect/encoding"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { AgentTokens } from "../AgentTokens.ts"
import { authenticate } from "./Authenticate.ts"

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]!)

const EPUB = "application/epub+zip"
const CATALOG = "application/atom+xml;profile=opds-catalog;kind=acquisition"

/**
 * E-reader apps sign in with HTTP Basic: any user name, and a personal API
 * token as the password. A token in a Bearer header or a browser session
 * works too.
 */
const caller = Effect.gen(function*() {
  const request = yield* HttpServerRequest.HttpServerRequest
  const authorization = request.headers["authorization"]
  if (authorization !== undefined && /^basic\s/i.test(authorization)) {
    const decoded = Base64.decodeString(authorization.trim().slice(6).trim())
    if (Result.isFailure(decoded)) return undefined
    const secret = decoded.success.slice(decoded.success.indexOf(":") + 1).trim()
    if (!secret.startsWith(TOKEN_PREFIX)) return undefined
    const owner = yield* (yield* ApiTokens).verify(secret)
    if (owner === undefined) return undefined
    return yield* (yield* AgentTokens).user(owner.userId)
  }
  const found = yield* authenticate
  return found?.user
})

const signIn = HttpServerResponse.text("Sign in with a personal API token as the password.", {
  status: 401,
  headers: { "www-authenticate": `Basic realm="Aruvi", charset="UTF-8"`, "cache-control": "no-store" }
})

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
  const config = yield* AppConfig
  return Layer.mergeAll(
    HttpRouter.add(
      "GET",
      "/opds",
      Effect.gen(function*() {
        const user = yield* caller
        if (user === undefined) return signIn
        const library = yield* Library
        const folders = (yield* library.listFolders(user.id)).filter((folder) => folder.query === null)
        const paths = folderPaths(folders)
        const updated = new Date().toISOString()
        const entry = (id: string, title: string, href: string, summary: string) =>
          `<entry><title>${escape(title)}</title><id>urn:aruvi:${escape(id)}</id><updated>${updated}</updated><content type="text">${escape(summary)}</content><link rel="http://opds-spec.org/acquisition" href="${escape(href)}" type="${EPUB}"/></entry>`
        const xml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opds="http://opds-spec.org/2010/catalog">
<id>urn:aruvi:opds:${escape(user.id)}</id>
<title>Aruvi</title>
<updated>${updated}</updated>
<author><name>Aruvi</name></author>
<link rel="self" href="${escape(config.publicUrl)}/opds" type="${CATALOG}"/>
<link rel="start" href="${escape(config.publicUrl)}/opds" type="${CATALOG}"/>
${entry("read-later", "Read later", `${config.publicUrl}/opds/read-later.epub`, "Your Read later list as a book.")}
${folders.map((folder) => entry(`folder:${folder.id}`, paths.get(folder.id)?.join(" / ") ?? folder.name, `${config.publicUrl}/opds/folders/${encodeURIComponent(folder.id)}.epub`, folder.itemCount === 1 ? "1 item" : `${folder.itemCount} items`)).join("\n")}
</feed>`
        return HttpServerResponse.text(xml, { contentType: `${CATALOG};charset=utf-8`, headers: { "cache-control": "no-store" } })
      })
    ),
    HttpRouter.add(
      "GET",
      "/opds/read-later.epub",
      Effect.gen(function*() {
        const user = yield* caller
        if (user === undefined) return signIn
        return book(yield* (yield* Exporter).epub(user.id, null), "aruvi-read-later")
      })
    ),
    HttpRouter.add(
      "GET",
      "/opds/folders/:file",
      Effect.gen(function*() {
        const user = yield* caller
        if (user === undefined) return signIn
        const { file } = yield* HttpRouter.params
        const id = (file ?? "").replace(/\.epub$/, "")
        const folders = yield* (yield* Library).listFolders(user.id)
        const folder = folders.find((candidate) => candidate.id === id && candidate.query === null)
        if (folder === undefined) return HttpServerResponse.text("No folder here.", { status: 404 })
        const path = folderPaths(folders).get(folder.id)?.join(" / ") ?? folder.name
        return book(yield* (yield* Exporter).epub(user.id, { id: folder.id, path }), "aruvi-folder")
      })
    )
  )
}))
