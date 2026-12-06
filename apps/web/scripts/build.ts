import { Console, Effect, FileSystem, Layer, Path, Schema, Stream } from "effect"
import { Command, Flag } from "effect/cli"
import { Digest } from "effect/crypto"
import { BunRuntime, BunServices } from "@effect/platform-bun"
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

/** Bundles the app with Bun's bundler, which resolves `index.html` and everything it links to. */
const bundle = (outdir: string, dev: boolean) =>
  Effect.gen(function*() {
    const path = yield* Path.Path
    const result = yield* Effect.promise(() =>
      Bun.build({
        entrypoints: [path.join(root, "src/index.html")],
        outdir,
        publicPath: "/",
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
    if (!result.success) {
      for (const log of result.logs) yield* Console.error(log)
      return yield* new BundleError({ message: "The web app didn't build." })
    }
    return result.outputs.length
  })

const build = (outdir: string, dev: boolean) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    yield* fs.remove(outdir, { recursive: true, force: true })
    const files = yield* bundle(outdir, dev)
    yield* writeManifest(outdir)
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
