import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Console, Effect, FileSystem, Path, Schema, Stream } from "effect"
import { Command, Flag } from "effect/cli"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { build as viteBuild, type InlineConfig } from "vite"
// The extension shares the app's version, which Release Please keeps in the root package.json.
import packageJson from "../../../package.json" with { type: "json" }
import { strings } from "../src/strings.ts"

/**
 * Builds the browser extension from one codebase into `dist/chromium` and
 * `dist/firefox`, which differ only in how the manifest names the
 * background script. Pass `--zip` for files to upload to the stores, and
 * `--watch` to rebuild on change.
 */
const root = import.meta.dirname + "/.."

class BuildError extends Schema.TaggedError<BuildError>()("BuildError", { message: Schema.String, cause: Schema.optionalKey(Schema.Defect()) }) {}

type Target = "chromium" | "firefox"
const targets: ReadonlyArray<Target> = ["chromium", "firefox"]

const iconSizes = [16, 32, 48, 128] as const
const icons = Object.fromEntries(iconSizes.map((size) => [String(size), `icons/icon-${size}.png`]))

/** The manifest for one browser. Chromium runs the background as a service worker, Firefox as an event page. */
const manifest = (target: Target) => ({
  manifest_version: 3,
  name: strings.appName,
  version: packageJson.version,
  description: strings.description,
  icons,
  action: {
    default_popup: "popup.html",
    default_title: strings.menu.page,
    default_icon: icons,
    // Firefox hides new buttons in its extensions menu; this puts it in the toolbar, like Chromium's pin.
    ...(target === "firefox" ? { default_area: "navbar" } : {})
  },
  // `activeTab` lets the popup read the tab it was opened on, and nothing else.
  permissions: ["activeTab", "contextMenus", "scripting", "storage"],
  // Asked for only when someone imports their bookmarks.
  optional_permissions: ["bookmarks"],
  // No key by default: people pick their own in the browser's shortcut settings.
  commands: { _execute_action: { description: strings.menu.page } },
  background: target === "chromium" ? { service_worker: "background.js" } : { scripts: ["background.js"] },
  ...(target === "firefox"
    ? {
      browser_specific_settings: {
        gecko: {
          id: "extension@aruvi.praveenjuge.com",
          strict_min_version: "128.0",
          data_collection_permissions: { required: ["none"] }
        }
      }
    }
    : { minimum_chrome_version: "126" })
})

const bundle = (outdir: string, dev: boolean, config: InlineConfig) =>
  Effect.tryPromise({
    try: () =>
      viteBuild({
        configFile: false,
        publicDir: false,
        logLevel: "warn",
        define: {
          "process.env.NODE_ENV": JSON.stringify(dev ? "development" : "production"),
          "import.meta.env.DEV": JSON.stringify(false)
        },
        ...config,
        build: {
          outDir: outdir,
          emptyOutDir: false,
          minify: !dev,
          sourcemap: dev,
          assetsInlineLimit: 0,
          modulePreload: false,
          chunkSizeWarningLimit: 2000,
          ...config.build
        }
      }),
    catch: (cause) => new BuildError({ message: "The extension didn't build.", cause })
  })

const zip = Effect.fnUntraced(function*(dir: string, file: string) {
  const fs = yield* FileSystem.FileSystem
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  yield* fs.remove(file, { force: true })
  const code = yield* spawner.exitCode(ChildProcess.make("zip", ["-qr", "-X", file, "."], { cwd: dir }))
  if (code !== 0) return yield* new BuildError({ message: `zip failed for ${dir}` })
})

const build = (options: { dev: boolean; zip: boolean }) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const dist = path.join(root, "dist")
    yield* fs.remove(dist, { recursive: true, force: true })
    const shared = path.join(dist, "shared")
    yield* bundle(shared, options.dev, { root: path.join(root, "src/popup"), build: { rolldownOptions: { input: path.join(root, "src/popup/popup.html") } } })
    // One plain script, which both browsers can run as their background.
    yield* bundle(shared, options.dev, { build: { lib: { entry: path.join(root, "src/background.ts"), name: "aruvi", formats: ["iife"], fileName: () => "background.js" } } })
    for (const target of targets) {
      const outdir = path.join(dist, target)
      yield* fs.copy(shared, outdir)
      yield* fs.makeDirectory(path.join(outdir, "icons"), { recursive: true })
      for (const size of iconSizes) {
        yield* fs.copyFile(path.join(root, `icons/icon-${size}.png`), path.join(outdir, `icons/icon-${size}.png`))
      }
      yield* fs.writeFileString(path.join(outdir, "manifest.json"), `${JSON.stringify(manifest(target), null, 2)}\n`)
      if (options.zip) yield* zip(outdir, path.join(dist, `aruvi-extension-${target}-${packageJson.version}.zip`))
    }
    yield* fs.remove(shared, { recursive: true })
    yield* Console.log(`extension: built ${targets.map((target) => `dist/${target}`).join(" and ")}`)
  })

const extension = Command.make(
  "extension",
  {
    dev: Flag.Boolean("dev").pipe(Flag.withDescription("An unminified build with source maps"), Flag.withDefault(false)),
    watch: Flag.Boolean("watch").pipe(Flag.withDescription("Rebuild when a file in src changes"), Flag.withDefault(false)),
    zip: Flag.Boolean("zip").pipe(Flag.withDescription("Also write a zip for each store"), Flag.withDefault(false))
  },
  Effect.fn(function*({ dev, watch, zip }) {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    if (!watch) return yield* build({ dev, zip })
    const rebuild = build({ dev: true, zip: false }).pipe(Effect.catchCause((cause) => Console.error(cause)))
    yield* rebuild
    yield* fs.watch(path.join(root, "src"), { recursive: true }).pipe(
      Stream.debounce("80 millis"),
      Stream.runForEach(() => rebuild)
    )
  })
)

Command.run(extension, { version: packageJson.version }).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain)
