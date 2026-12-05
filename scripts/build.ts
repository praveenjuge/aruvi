/**
 * Builds the web app and compiles the `aruvi` command, server included, into one executable per target,
 * with the web build embedded.
 *
 *   bun scripts/build.ts                     # the current platform
 *   bun scripts/build.ts --target=linux-x64  # one or more, comma separated
 *   bun scripts/build.ts --target=all
 */
import { Config, Console, Effect, FileSystem, Option, Path, Schema } from "effect"
import { Command, Flag } from "effect/cli"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { createRequire } from "node:module"
import { CliServicesLive, runMain } from "../packages/core/src/Platform.ts"

const allTargets = ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64"] as const
type Target = (typeof allTargets)[number]

class BuildError extends Schema.TaggedError<BuildError>()("BuildError", { message: Schema.String }) {}

const root = import.meta.dirname + "/.."

const parseTargets = (arg: Option.Option<string>) =>
  Effect.gen(function*() {
    if (Option.isNone(arg)) return [`${process.platform}-${process.arch}` as Target]
    if (arg.value === "all") return allTargets
    const targets = arg.value.split(",")
    for (const target of targets) {
      if (!allTargets.includes(target as Target)) return yield* new BuildError({ message: `Unknown target ${target}` })
    }
    return targets as ReadonlyArray<Target>
  })

/** Runs a command from the repository root, its output going to this terminal, and fails unless it succeeds. */
const run = (command: string, args: ReadonlyArray<string>) =>
  Effect.gen(function*() {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const code = yield* spawner.exitCode(ChildProcess.make(command, args, { cwd: root, stdout: "inherit", stderr: "inherit" }))
    if (code !== 0) return yield* new BuildError({ message: `Failed: ${[command, ...args].join(" ")}` })
  })

/** Every file under a directory. */
const listFiles = (dir: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const files: Array<string> = []
    for (const name of yield* fs.readDirectory(dir, { recursive: true })) {
      const file = path.join(dir, name)
      if ((yield* fs.stat(file)).type === "File") files.push(file)
    }
    return files.sort()
  })

/** An entry module that registers the embedded files, then runs the `aruvi` command. */
const writeEntry = (target: Target, version: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const webDist = path.join(root, "apps/web/dist")
    const buildDir = path.join(root, "dist/.build")
    const webFiles = (yield* listFiles(webDist)).filter((file) => !file.endsWith(".map"))
    const imports = webFiles.map((file, i) => `import web${i} from ${JSON.stringify(file)} with { type: "file" }`)
    const entries = webFiles.map((file, i) => `  [${JSON.stringify("/" + path.relative(webDist, file))}, web${i}]`)
    // @peculiar/x509 (used for passkeys) needs this polyfill to run before
    // tsyringe, and bundling can reorder them, so it loads first.
    const reflect = createRequire(path.join(root, "apps/server/package.json")).resolve("reflect-metadata")
    const source = [
      `import ${JSON.stringify(reflect)}`,
      `import { embedded } from ${JSON.stringify(path.join(root, "packages/core/src/Embedded.ts"))}`,
      ...imports,
      "",
      `embedded.webAssets = new Map([\n${entries.join(",\n")}\n])`,
      `process.env.ARUVI_VERSION ??= ${JSON.stringify(version)}`,
      "",
      `await import(${JSON.stringify(path.join(root, "apps/cli/src/main.ts"))})`,
      ""
    ].join("\n")
    yield* fs.makeDirectory(buildDir, { recursive: true })
    const entry = path.join(buildDir, `entry-${target}.ts`)
    yield* fs.writeFileString(entry, source)
    return entry
  })

const build = Command.make(
  "build",
  { target: Flag.String("target").pipe(Flag.withDescription("linux-x64, linux-arm64, darwin-x64, darwin-arm64, or all"), Flag.optional) },
  Effect.fn(function*({ target }) {
    const path = yield* Path.Path
    const version = yield* Config.String("ARUVI_VERSION").pipe(Config.withDefault("dev"))
    const targets = yield* parseTargets(target)
    yield* run("bun", ["run", "apps/web/build.ts"])
    for (const target of targets) {
      const entry = yield* writeEntry(target, version)
      const outfile = path.join(root, "dist", `aruvi-${target}`)
      yield* run("bun", ["build", "--compile", "--minify", `--target=bun-${target}`, entry, "--outfile", outfile])
      yield* Console.log(`built ${path.relative(path.resolve(root), outfile)}`)
    }
  })
)

Command.run(build, { version: "dev" }).pipe(Effect.provide(CliServicesLive), runMain)
