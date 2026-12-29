import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Console, Effect, FileSystem, Path, Schema } from "effect"
import { build as viteBuild } from "vite"
// The command shares the app's version, which Release Please keeps in the root package.json.
import packageJson from "../../../package.json" with { type: "json" }

/**
 * Bundles the `aruvi` command into one file, in a package of its own at
 * `apps/cli/dist` that's ready for `npm publish`. With nothing to install
 * beside it, `npx aruvi-cli` starts fast and brings no one else's code later.
 */
const root = import.meta.dirname + "/.."

class BuildError extends Schema.TaggedError<BuildError>()("BuildError", { message: Schema.String, cause: Schema.Defect() }) {}

const manifest = {
  // npm refuses plain "aruvi", as too close to "argv".
  name: "aruvi-cli",
  version: packageJson.version,
  description: "Save to and search your Aruvi library from the command line.",
  keywords: ["aruvi", "bookmarks", "notes", "self-hosted", "cli", "agents"],
  homepage: "https://aruvi.praveenjuge.com",
  bugs: "https://github.com/praveenjuge/aruvi/issues",
  // npm checks that a release came from this repository.
  repository: { type: "git", url: "git+https://github.com/praveenjuge/aruvi.git", directory: "apps/cli" },
  license: "MIT",
  type: "module",
  bin: { aruvi: "aruvi.js" },
  engines: packageJson.engines
}

const build = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const outDir = path.join(root, "dist")
  yield* Effect.tryPromise({
    try: () =>
      viteBuild({
        configFile: false,
        publicDir: false,
        root,
        logLevel: "warn",
        ssr: { noExternal: true },
        build: {
          ssr: "src/main.ts",
          target: "node22",
          outDir,
          emptyOutDir: true,
          minify: true,
          // The licences of what's bundled ask to travel with it.
          license: { fileName: "THIRD-PARTY.md" },
          rolldownOptions: { output: { entryFileNames: "aruvi.js", banner: "#!/usr/bin/env node", codeSplitting: false } }
        }
      }),
    catch: (cause) => new BuildError({ message: "The aruvi command didn't build.", cause })
  })
  yield* fs.chmod(path.join(outDir, "aruvi.js"), 0o755)
  yield* fs.writeFileString(path.join(outDir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`)
  yield* fs.copyFile(path.join(root, "README.md"), path.join(outDir, "README.md"))
  yield* fs.copyFile(path.join(root, "../../LICENSE"), path.join(outDir, "LICENSE"))
  yield* Console.log(`cli: built aruvi ${manifest.version} in apps/cli/dist`)
})

build.pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain)
