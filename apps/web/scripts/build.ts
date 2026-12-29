import { Console, Effect, FileSystem, Layer, Path, Schema, Stream } from "effect"
import { Command, Flag } from "effect/cli"
import { Digest } from "effect/crypto"
import { HttpRouter } from "effect/http"
import { HttpApiScalar } from "effect/http-api"
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { build as viteBuild, type InlineConfig } from "vite"
import { Api } from "@aruvi/api/Api"
import { strings } from "../src/strings.ts"

/**
 * Bundles the web app into `apps/web/dist`. Pass `--watch` to only rebuild on change,
 * and `--dev` for an unminified build with the Effect UI devtools, which goes in
 * `apps/web/dist-dev` so a production build never replaces it under `pnpm dev`.
 */
const root = import.meta.dirname + "/.."

class BundleError extends Schema.TaggedError<BundleError>()("BundleError", { message: Schema.String, cause: Schema.Defect() }) {}

const icons = [
  { file: "icon-192.png", sizes: "192x192", purpose: "any" },
  { file: "icon-512.png", sizes: "512x512", purpose: "any" },
  { file: "icon-maskable-512.png", sizes: "512x512", purpose: "maskable" }
]

/**
 * Writes the web app manifest, which makes Aruvi installable and puts it in
 * the phone's share sheet. Its icons are copied under hashed names like the
 * bundle's other assets; the manifest itself keeps a fixed name. Vite resolves
 * every link in `index.html`, so the link to the manifest is added here.
 */
const writeManifest = (outdir: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const digest = yield* Digest.Digest
    const iconEntries = yield* Effect.forEach(icons, ({ file, sizes, purpose }) =>
      Effect.gen(function*() {
        const bytes = yield* fs.readFile(path.join(root, "src/icons", file))
        const hash = (yield* digest.digestHex(Digest.md5, bytes)).slice(0, 8)
        const name = `assets/${path.basename(file, ".png")}-${hash}.png`
        yield* fs.writeFile(path.join(outdir, name), bytes)
        return { src: `/${name}`, sizes, type: "image/png", purpose }
      }))
    const manifest = {
      id: "/",
      name: strings.appName,
      short_name: strings.appName,
      description: strings.appDescription,
      start_url: "/",
      scope: "/",
      display: "standalone",
      background_color: "#ffffff",
      theme_color: "#ffffff",
      icons: iconEntries,
      share_target: { action: "/share", method: "GET", params: { title: "title", text: "text", url: "url" } }
    }
    yield* fs.writeFileString(path.join(outdir, "manifest.webmanifest"), `${JSON.stringify(manifest, null, 2)}\n`)
    const page = path.join(outdir, "index.html")
    const html = yield* fs.readFileString(page)
    yield* fs.writeFileString(page, html.replace("</head>", `<link rel="manifest" href="/manifest.webmanifest" /></head>`))
  })

/**
 * Adds a Content-Security-Policy to the page: scripts only from Aruvi itself
 * plus the one inline theme script, by its hash; no plugins, frames or
 * foreign forms. Images may come from anywhere, since saved pages show their
 * own favicons and previews. Development builds also reach the devtools server.
 */
const writeCsp = (outdir: string, dev: boolean) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const digest = yield* Digest.Digest
    const page = path.join(outdir, "index.html")
    const html = yield* fs.readFileString(page)
    const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]!)
    const hashes = yield* Effect.forEach(inline, (code) =>
      Effect.map(digest.digest(Digest.sha256, new TextEncoder().encode(code)), (bytes) => `'sha256-${Buffer.from(bytes).toString("base64")}'`))
    const devtools = dev ? " http://127.0.0.1:4774 ws://127.0.0.1:4774" : ""
    const policy = [
      "default-src 'self'",
      `script-src 'self' ${hashes.join(" ")}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https: http:",
      `connect-src 'self'${devtools}`,
      `frame-src ${dev ? "'self' blob: data:" : "'none'"}`,
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'"
    ].join("; ")
    yield* fs.writeFileString(page, html.replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${policy}" />`))
  })

/**
 * Has the browser ask for the app and the session along with the page, instead
 * of one after the other. The start module waits for the language before it
 * loads the app, so nothing else would tell the browser that it's needed.
 */
const writePreloads = (outdir: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const page = path.join(outdir, "index.html")
    const html = yield* fs.readFileString(page)
    const read = (name: string) => fs.readFileString(path.join(outdir, "assets", name))
    const files = yield* fs.readDirectory(path.join(outdir, "assets"))
    const app = files.find((name) => /^App-.*\.js$/.test(name))
    if (app === undefined) return yield* new BundleError({ message: "There's no App chunk to preload.", cause: files })
    // The app, and what it can't start without, found from its static imports.
    const needed = new Set([app])
    for (const name of needed) {
      for (const [, imported] of (yield* read(name)).matchAll(/(?:from|import)\s*"\.\/([\w.-]+\.js)"/g)) needed.add(imported!)
    }
    const links = [...needed].filter((name) => !html.includes(name)).map((name) => `<link rel="modulepreload" crossorigin href="/assets/${name}" />`)
    yield* fs.writeFileString(page, html.replace("</head>", `${links.join("")}<link rel="preload" as="fetch" crossorigin href="/api/v1/session" /></head>`))
  })

/**
 * What Cloudflare needs to serve the build itself: the headers to send, and
 * the files to leave out. The headers match `SecurityHeaders` in `ResponseMiddleware.ts`.
 */
const writeCloudflareFiles = (outdir: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const html = yield* fs.readFileString(path.join(outdir, "index.html"))
    // A domain with Early Hints on sends these before the page itself.
    const hints = [
      ...Array.from(html.matchAll(/href="(\/assets\/[\w.-]+\.css)"/g), ([, href]) => `<${href}>; rel=preload; as=style; crossorigin`),
      ...Array.from(html.matchAll(/(?:src|href)="(\/assets\/[\w.-]+\.js)"/g), ([, href]) => `<${href}>; rel=preload; as=script; crossorigin`)
    ]
    const headers = `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: DENY
  Cross-Origin-Opener-Policy: same-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()
  Strict-Transport-Security: max-age=31536000
  Cache-Control: no-cache

/
  Link: ${hints.join(", ")}

/assets/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable
`
    yield* fs.writeFileString(path.join(outdir, "_headers"), headers)
    yield* fs.writeFileString(path.join(outdir, ".assetsignore"), "*.map\n")
  })

/**
 * Writes the API reference as a page of its own. Its viewer is 5 MB, so it's
 * a file Cloudflare serves, and the Worker never carries it.
 */
const writeApiReference = (outdir: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const html = yield* Effect.acquireUseRelease(
      Effect.sync(() => HttpRouter.toWebHandler(HttpApiScalar.layer(Api, { path: "/api/v1/docs" }), { disableLogger: true })),
      ({ handler }) => Effect.promise(() => handler(new Request("http://localhost/api/v1/docs")).then((response) => response.text())),
      ({ dispose }) => Effect.promise(dispose)
    )
    yield* fs.makeDirectory(path.join(outdir, "api/v1"), { recursive: true })
    yield* fs.writeFileString(path.join(outdir, "api/v1/docs.html"), html)
  })

/** Bundles the app from `index.html` and everything it links to, then the service worker. */
const bundle = (outdir: string, dev: boolean) =>
  Effect.gen(function*() {
    const path = yield* Path.Path
    const run = (config: InlineConfig) =>
      Effect.tryPromise({
        try: () =>
          viteBuild({
            configFile: false,
            root: path.join(root, "src"),
            publicDir: false,
            logLevel: "warn",
            define: {
              "process.env.NODE_ENV": JSON.stringify(dev ? "development" : "production"),
              "import.meta.env.DEV": JSON.stringify(dev)
            },
            ...config,
            build: { outDir: outdir, emptyOutDir: false, minify: !dev, assetsInlineLimit: 0, ...config.build }
          }),
        catch: (cause) => new BundleError({ message: "The web app didn't build.", cause })
      })
    yield* run({
      build: {
        sourcemap: true,
        // Every browser that runs the app preloads modules by itself.
        modulePreload: { polyfill: false },
        // The app is one download on purpose; pages few people open are split off with `Component.lazy`.
        chunkSizeWarningLimit: 2000
      }
    })
    // The service worker keeps a fixed name at the root, so it can cover the whole app.
    yield* run({ build: { lib: { entry: path.join(root, "src/sw.ts"), name: "aruvi", formats: ["iife"], fileName: () => "sw.js" } } })
  })

const build = (outdir: string, dev: boolean) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    yield* fs.remove(outdir, { recursive: true, force: true })
    yield* bundle(outdir, dev)
    yield* writeManifest(outdir)
    yield* writePreloads(outdir)
    yield* writeCsp(outdir, dev)
    yield* writeApiReference(outdir)
    yield* writeCloudflareFiles(outdir)
    yield* Console.log(`web: built ${path.relative(root, outdir)}`)
  })

const web = Command.make(
  "web",
  {
    dev: Flag.Boolean("dev").pipe(Flag.withDescription("An unminified build with the Effect UI devtools, in dist-dev"), Flag.withDefault(false)),
    watch: Flag.Boolean("watch").pipe(Flag.withDescription("Keep the build that's there, and rebuild when a file in src changes"), Flag.withDefault(false))
  },
  Effect.fn(function*({ dev, watch }) {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const outdir = path.join(root, dev ? "dist-dev" : "dist")
    if (!watch) return yield* build(outdir, dev)
    // While watching, a failed build is reported and the next change tries again.
    const rebuild = build(outdir, dev).pipe(Effect.catchCause((cause) => Console.error(cause)))
    yield* Console.log("web: watching for changes")
    yield* fs.watch(path.join(root, "src"), { recursive: true }).pipe(
      Stream.debounce("80 millis"),
      Stream.runForEach(() => rebuild)
    )
  })
)

Command.run(web, { version: "dev" }).pipe(
  Effect.provide(Layer.mergeAll(NodeServices.layer, Digest.layerWebCrypto)),
  NodeRuntime.runMain
)
