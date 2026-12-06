import { embedded } from "@aruvi/core/Embedded"
import { Config, Effect, FileSystem, Layer, Option, Path } from "effect"
import { HttpPlatform, HttpRouter, HttpServerRequest, HttpServerResponse, Mime } from "effect/http"
import * as NodePath from "node:path"
import { fileURLToPath } from "node:url"

const devRoot = NodePath.resolve(NodePath.dirname(fileURLToPath(import.meta.url)), "../../../../web/dist")

const securityHeaders = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY"
}

/** Hashed bundle files never change, so browsers may keep them forever. The page and its manifest keep fixed names. */
const cacheControl = (path: string) =>
  path.endsWith(".html") || path.endsWith(".webmanifest") ? "no-cache" : "public, max-age=31536000, immutable"

/** Finds the file on disk for a URL path, or nothing. */
type Lookup = (urlPath: string) => Effect.Effect<string | undefined>

/** The build writes these next to each text file; the first the browser takes is sent. */
const encodings = [{ name: "br", suffix: ".br" }, { name: "gzip", suffix: ".gz" }] as const

/** The encodings an `Accept-Encoding` header allows, ignoring any it gives a weight of zero. */
const accepted = (header: string | undefined) =>
  new Set((header ?? "").split(",").flatMap((part) => {
    const [name, ...params] = part.trim().toLowerCase().split(";")
    const refused = params.some((param) => /^\s*q\s*=\s*0(\.0*)?\s*$/.test(param))
    return name === undefined || name === "" || refused ? [] : [name]
  }))

/**
 * Serves the web build, falling back to `index.html` for app routes so the
 * client router can take over. A precompressed copy is sent when the browser
 * accepts it, so nothing is compressed while serving.
 */
const webRoute = (lookup: Lookup) =>
  Layer.unwrap(Effect.gen(function*() {
    const platform = yield* HttpPlatform.HttpPlatform
    return HttpRouter.add(
      "GET",
      "/*",
      Effect.gen(function*() {
        const request = yield* HttpServerRequest.HttpServerRequest
        const url = new URL(request.url, "http://localhost")
        const direct = yield* lookup(url.pathname)
        const isAppRoute = NodePath.extname(url.pathname) === ""
        const servedAs = direct === undefined && isAppRoute ? "/index.html" : url.pathname
        const file = direct ?? (isAppRoute ? yield* lookup(servedAs) : undefined)
        if (file === undefined) return HttpServerResponse.empty({ status: 404 })

        const accepts = accepted(request.headers["accept-encoding"])
        let encoded: { readonly name: string; readonly file: string } | undefined
        for (const encoding of encodings) {
          if (!accepts.has(encoding.name)) continue
          const found = yield* lookup(servedAs + encoding.suffix)
          if (found !== undefined) {
            encoded = { name: encoding.name, file: found }
            break
          }
        }
        const hasEncoded = encoded !== undefined || (yield* lookup(servedAs + ".gz")) !== undefined
        const response = yield* platform.fileResponse(encoded?.file ?? file, {
          headers: {
            "content-type": Option.getOrElse(Mime.getType(servedAs), () => "application/octet-stream"),
            "cache-control": cacheControl(servedAs),
            ...(encoded === undefined ? {} : { "content-encoding": encoded.name }),
            ...(hasEncoded ? { vary: "accept-encoding" } : {}),
            ...securityHeaders
          }
        }).pipe(Effect.orDie)
        // Embedded files all have the same modified time, so an ETag made from
        // their size and time could match a different release's file.
        return response.pipe(HttpServerResponse.removeHeader("etag"), HttpServerResponse.removeHeader("last-modified"))
      })
    )
  }))

/** Files embedded in the binary, by URL path. */
const embeddedLookup = (assets: ReadonlyMap<string, string>): Lookup => (urlPath) => Effect.succeed(assets.get(urlPath))

/** Files in a folder on disk. A path that leaves the folder finds nothing. */
const diskLookup = (root: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const base = path.resolve(root)
    return ((urlPath) =>
      Effect.try(() => path.join(base, decodeURIComponent(urlPath))).pipe(
        Effect.flatMap((file) =>
          file.startsWith(base + path.sep)
            ? Effect.map(fs.stat(file), (info) => info.type === "File" ? file : undefined)
            : Effect.undefined
        ),
        Effect.orElseSucceed(() => undefined)
      )) satisfies Lookup
  })

/**
 * The web build embedded in the binary or, without one, `apps/web/dist` or
 * the folder in `ARUVI_WEB_DIR`. `bun run dev` points it at its own build, so
 * production builds don't replace the page a dev server is showing.
 */
export const WebRoutes = Layer.unwrap(Effect.gen(function*() {
  if (embedded.webAssets !== undefined) return webRoute(embeddedLookup(embedded.webAssets))
  const root = yield* Config.String("ARUVI_WEB_DIR").pipe(Config.withDefault(devRoot))
  return webRoute(yield* diskLookup(root))
}))
