/**
 * Builds the web app and compiles the `aruvi` command, server included, into one executable per target,
 * with the web build and the sqlite-vec library embedded.
 *
 *   bun scripts/build.ts                     # the current platform
 *   bun scripts/build.ts --target=linux-x64  # one or more, comma separated
 *   bun scripts/build.ts --target=all
 */
import * as NodeCrypto from "node:crypto"
import * as NodeFs from "node:fs"
import * as NodePath from "node:path"

const root = NodePath.resolve(import.meta.dir, "..")
const dist = NodePath.join(root, "dist")
const webDist = NodePath.join(root, "apps/web/dist")
const cacheDir = NodePath.join(dist, ".cache")
const buildDir = NodePath.join(dist, ".build")

const allTargets = ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64"] as const
type Target = (typeof allTargets)[number]

const vecVersion: string = JSON.parse(
  NodeFs.readFileSync(NodePath.join(root, "packages/core/package.json"), "utf8")
).dependencies["sqlite-vec"]

const version: string = process.env.ARUVI_VERSION ?? "dev"

const parseTargets = (): ReadonlyArray<Target> => {
  const arg = process.argv.find((a) => a.startsWith("--target="))?.slice("--target=".length)
  if (arg === undefined) return [`${process.platform}-${process.arch}` as Target]
  if (arg === "all") return allTargets
  const targets = arg.split(",")
  for (const target of targets) {
    if (!allTargets.includes(target as Target)) throw new Error(`Unknown target ${target}`)
  }
  return targets as ReadonlyArray<Target>
}

const run = async (cmd: ReadonlyArray<string>, cwd = root) => {
  const proc = Bun.spawn([...cmd], { cwd, stdout: "inherit", stderr: "inherit" })
  if ((await proc.exited) !== 0) throw new Error(`Failed: ${cmd.join(" ")}`)
}

/** Downloads the sqlite-vec build for a target and checks it against npm's integrity hash. */
const vecLibrary = async (target: Target) => {
  const pkg = `sqlite-vec-${target}`
  const ext = target.startsWith("darwin") ? "dylib" : "so"
  const dir = NodePath.join(cacheDir, `${pkg}-${vecVersion}`)
  const file = NodePath.join(dir, "package", `vec0.${ext}`)
  if (NodeFs.existsSync(file)) return file

  const meta = await (await fetch(`https://registry.npmjs.org/${pkg}/${vecVersion}`)).json() as {
    dist: { tarball: string; integrity: string }
  }
  const tarball = new Uint8Array(await (await fetch(meta.dist.tarball)).arrayBuffer())
  const [algorithm, expected] = meta.dist.integrity.split("-", 2) as [string, string]
  const actual = NodeCrypto.createHash(algorithm).update(tarball).digest("base64")
  if (actual !== expected) throw new Error(`Integrity check failed for ${pkg}@${vecVersion}`)

  NodeFs.mkdirSync(dir, { recursive: true })
  const archive = NodePath.join(dir, "package.tgz")
  NodeFs.writeFileSync(archive, tarball)
  await run(["tar", "-xzf", archive, "-C", dir])
  if (!NodeFs.existsSync(file)) throw new Error(`${pkg} has no vec0.${ext}`)
  return file
}

const listFiles = (dir: string): Array<string> =>
  NodeFs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = NodePath.join(dir, entry.name)
    return entry.isDirectory() ? listFiles(path) : [path]
  })

/** An entry module that registers the embedded files, then runs the `aruvi` command. */
const writeEntry = (target: Target, vecPath: string) => {
  const webFiles = listFiles(webDist).filter((file) => !file.endsWith(".map"))
  const imports = webFiles.map((file, i) => `import web${i} from ${JSON.stringify(file)} with { type: "file" }`)
  const entries = webFiles.map((file, i) => `  [${JSON.stringify("/" + NodePath.relative(webDist, file))}, web${i}]`)
  // @peculiar/x509 (used for passkeys) needs this polyfill to run before
  // tsyringe, and bundling can reorder them, so it loads first.
  const reflect = Bun.resolveSync("reflect-metadata", NodePath.join(root, "apps/server"))
  const source = [
    `import ${JSON.stringify(reflect)}`,
    `import { embedded } from ${JSON.stringify(NodePath.join(root, "packages/core/src/Embedded.ts"))}`,
    `import vecLibrary from ${JSON.stringify(vecPath)} with { type: "file" }`,
    ...imports,
    "",
    "embedded.vecLibrary = vecLibrary",
    `embedded.webAssets = new Map([\n${entries.join(",\n")}\n])`,
    `process.env.ARUVI_VERSION ??= ${JSON.stringify(version)}`,
    "",
    `await import(${JSON.stringify(NodePath.join(root, "apps/cli/src/main.ts"))})`,
    ""
  ].join("\n")
  NodeFs.mkdirSync(buildDir, { recursive: true })
  const path = NodePath.join(buildDir, `entry-${target}.ts`)
  NodeFs.writeFileSync(path, source)
  return path
}

const targets = parseTargets()
await run(["bun", "run", "apps/web/build.ts"])
for (const target of targets) {
  const entry = writeEntry(target, await vecLibrary(target))
  const outfile = NodePath.join(dist, `aruvi-${target}`)
  await run([
    "bun",
    "build",
    "--compile",
    "--minify",
    `--target=bun-${target}`,
    entry,
    "--outfile",
    outfile
  ])
  console.log(`built ${NodePath.relative(root, outfile)}`)
}
