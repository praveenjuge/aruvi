import { Console, Effect, FileSystem, Layer, Path, Schema, Stream } from "effect"
import { Command, Flag } from "effect/cli"
import { Digest } from "effect/crypto"
import { BunRuntime, BunServices } from "@effect/platform-bun"
import * as NodeZlib from "node:zlib"
import { strings } from "../src/strings.ts"

/**
 * Bundles the web app into `apps/web/dist`. Pass `--watch` to rebuild on change,
 * and `--dev` for an unminified build with the Effect UI devtools, which goes in
 * `apps/web/dist-dev` so a production build never replaces it under `bun run dev`.
 */
const root = import.meta.dirname + "/.."

class BundleError extends Schema.TaggedError<BundleError>()("BundleError", { message: Schema.String }) {}

const icons = [
  { file: "icon-192.png", sizes: "192x192", purpose: "any" },
  { file: "icon-512.png", sizes: "512x512", purpose: "any" },
  { file: "icon-maskable-512.png", sizes: "512x512", purpose: "maskable" }
]

/**
 * Writes the web app manifest, which makes Aruvi installable and puts it in
 * the phone's share sheet. Its icons are copied under hashed names like the
 * bundle's other assets; the manifest itself keeps a fixed name. The bundler
 * resolves every link in `index.html`, so the link to the manifest is added here.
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

/** Text files worth sending compressed. Source maps only reach devtools, so they're left as they are. */
const compressible = [".html", ".js", ".css", ".svg", ".webmanifest"]

/**
 * Writes a Brotli and a gzip copy beside each text file, at the highest
 * levels, so the server sends them as they are and never compresses while
 * serving. Small files aren't worth it.
 */
const precompress = (outdir: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const files = (yield* fs.readDirectory(outdir, { recursive: true }))
      .filter((file) => compressible.includes(path.extname(file)))
    yield* Effect.forEach(files, (file) =>
      Effect.gen(function*() {
        const full = path.join(outdir, file)
        const bytes = yield* fs.readFile(full)
        if (bytes.length < 1024) return
        const brotli = NodeZlib.brotliCompressSync(bytes, {
          params: {
            [NodeZlib.constants.BROTLI_PARAM_QUALITY]: NodeZlib.constants.BROTLI_MAX_QUALITY,
            [NodeZlib.constants.BROTLI_PARAM_SIZE_HINT]: bytes.length
          }
        })
        yield* fs.writeFile(`${full}.br`, brotli)
        yield* fs.writeFile(`${full}.gz`, NodeZlib.gzipSync(bytes, { level: 9 }))
      }), { concurrency: 4, discard: true })
  })

/**
 * What Cloudflare needs to serve the build itself: the headers to send, and
 * the files to leave out. It compresses as it sends, so the compressed copies
 * stay behind. The headers match `SecurityHeaders` in `ResponseMiddleware.ts`.
 */
const writeCloudflareFiles = (outdir: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const headers = `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: DENY
  Cross-Origin-Opener-Policy: same-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()
  Strict-Transport-Security: max-age=31536000
  Cache-Control: no-cache

/assets/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable
`
    yield* fs.writeFileString(path.join(outdir, "_headers"), headers)
    yield* fs.writeFileString(path.join(outdir, ".assetsignore"), "*.br\n*.gz\n*.map\n")
  })

/** Bundles the app with Bun's bundler, which resolves `index.html` and everything it links to. */
const bundle = (outdir: string, dev: boolean) =>
  Effect.gen(function*() {
    const path = yield* Path.Path
    const result = yield* Effect.promise(() =>
      Bun.build({
        entrypoints: [path.join(root, "src/index.html")],
        outdir,
        publicPath: "/",
        // Pages loaded with `Component.lazy` go in chunks of their own.
        splitting: true,
        minify: !dev,
        sourcemap: "linked",
        naming: { entry: "[name].[ext]", chunk: "assets/[name]-[hash].[ext]", asset: "assets/[name]-[hash].[ext]" },
        define: {
          "process.env.NODE_ENV": JSON.stringify(dev ? "development" : "production"),
          "import.meta.env.DEV": JSON.stringify(dev)
        },
        throw: false
      })
    )
    // The service worker keeps a fixed name at the root, so it can cover the whole app.
    const worker = yield* Effect.promise(() =>
      Bun.build({
        entrypoints: [path.join(root, "src/sw.ts")],
        outdir,
        minify: !dev,
        naming: { entry: "sw.js" },
        throw: false
      })
    )
    if (!result.success || !worker.success) {
      for (const log of [...result.logs, ...worker.logs]) yield* Console.error(log)
      return yield* new BundleError({ message: "The web app didn't build." })
    }
    return result.outputs.length + worker.outputs.length
  })

const build = (outdir: string, dev: boolean) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    yield* fs.remove(outdir, { recursive: true, force: true })
    const files = yield* bundle(outdir, dev)
    yield* writeManifest(outdir)
    yield* writeCsp(outdir, dev)
    if (!dev) yield* precompress(outdir)
    yield* writeCloudflareFiles(outdir)
    yield* Console.log(`web: built ${files} files`)
  })

const web = Command.make(
  "web",
  {
    dev: Flag.Boolean("dev").pipe(Flag.withDescription("An unminified build with the Effect UI devtools, in dist-dev"), Flag.withDefault(false)),
    watch: Flag.Boolean("watch").pipe(Flag.withDescription("Rebuild when a file in src changes"), Flag.withDefault(false))
  },
  Effect.fn(function*({ dev, watch }) {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const outdir = path.join(root, dev ? "dist-dev" : "dist")
    if (!watch) return yield* build(outdir, dev)
    // While watching, a failed build is reported and the next change tries again.
    const rebuild = build(outdir, dev).pipe(Effect.catchCause((cause) => Console.error(cause)))
    yield* rebuild
    yield* fs.watch(path.join(root, "src"), { recursive: true }).pipe(
      Stream.debounce("80 millis"),
      Stream.runForEach(() => rebuild)
    )
  })
)

Command.run(web, { version: "dev" }).pipe(
  Effect.provide(Layer.mergeAll(BunServices.layer, Digest.layerWebCrypto)),
  BunRuntime.runMain
)
