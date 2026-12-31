import { spawnSync } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { isNewer, type Pinned, PINNED, SOURCE } from "./releases.ts"

/**
 * Puts Aruvi on Cloudflare: `pnpm build`, then `pnpm run deploy`. Cloudflare
 * runs both for a copy made with the deploy button. Anything after `deploy`
 * goes to `wrangler deploy`, such as `--dry-run`.
 *
 * A copy that has moved to a newer release fetches that release and hands over
 * to its own build and deploy commands, with `ARUVI_COPY` saying where the copy is.
 * Each update brings a copy that release's version of this folder. `update.ts` runs
 * with nothing installed, so what it imports from here only uses Node itself.
 */
const readJson = async <A>(file: string) => JSON.parse(await readFile(file, "utf8")) as A

export type Run = (command: ReadonlyArray<string>, cwd: string, env?: Record<string, string>) => void

export const run: Run = ([command, ...args], cwd, env = {}) => {
  const { status, error } = spawnSync(command!, args, { cwd, stdio: "inherit", env: { ...process.env, ...env } })
  if (error !== undefined) throw error
  if (status !== 0) throw new Error(`${command} ${args.join(" ")} stopped with ${status}.`)
}

const download = async (version: string) => {
  const response = await fetch(`https://github.com/praveenjuge/aruvi/releases/download/v${version}/${SOURCE}`, { headers: { "user-agent": "aruvi" } })
  if (!response.ok) throw new Error(`Aruvi ${version} couldn't be downloaded (${response.status}).`)
  return new Uint8Array(await response.arrayBuffer())
}

const releaseDir = ({ version, sha256 }: Pinned) => join(tmpdir(), `aruvi-${version}-${sha256.slice(0, 12)}`)

export const fetchRelease = async (pinned: Pinned, get = download) => {
  const archive = await get(pinned.version)
  if (createHash("sha256").update(archive).digest("hex") !== pinned.sha256) {
    throw new Error(`Aruvi ${pinned.version} isn't the file that was released, so it wasn't deployed.`)
  }
  const dir = await mkdtemp(join(tmpdir(), "aruvi-release-"))
  const file = join(dir, SOURCE)
  await writeFile(file, archive)
  run(["tar", "-xzf", file, "-C", dir, "--strip-components=1"], dir)
  const place = releaseDir(pinned)
  await rm(place, { recursive: true, force: true })
  await rename(dir, place)
  return place
}

/** What a copy decides for itself: its name, addresses and bucket. The rest comes with the release. */
interface Config {
  name?: string
  account_id?: string
  workers_dev?: boolean
  routes?: ReadonlyArray<unknown>
  vars?: Record<string, unknown>
  r2_buckets?: ReadonlyArray<{ binding: string; bucket_name?: string }>
}

export const mergeConfig = (release: Config, copy: Config): Config => {
  const merged: Config = { ...release }
  if (copy.name !== undefined) merged.name = copy.name
  if (copy.account_id !== undefined) merged.account_id = copy.account_id
  if (copy.workers_dev !== undefined) merged.workers_dev = copy.workers_dev
  if (copy.routes !== undefined) merged.routes = copy.routes
  if (copy.vars !== undefined && Object.keys(copy.vars).length > 0) merged.vars = { ...release.vars, ...copy.vars }
  merged.r2_buckets = (release.r2_buckets ?? []).map((bucket) => ({
    ...bucket,
    ...copy.r2_buckets?.find(({ binding }) => binding === bucket.binding)
  }))
  return merged
}

/** Reads the release's own `wrangler.jsonc`, whose comments are all on lines of their own. */
export const readOwnConfig = async (dir: string) =>
  JSON.parse((await readFile(join(dir, "wrangler.jsonc"), "utf8")).replace(/^\s*\/\/.*$/gm, "")) as Config

/**
 * Where a copy's code is and whether it updates itself, so its admin page can link there.
 * Only for Cloudflare's own builds: a deploy from someone's computer isn't one GitHub can start.
 */
const sourceVar = (copy: string) => {
  const branch = process.env["WORKERS_CI_BRANCH"]
  if (branch === undefined || !/^\S+$/.test(branch)) return []
  const { stdout } = spawnSync("git", ["remote", "get-url", "origin"], { cwd: copy, encoding: "utf8" })
  // Only the name is taken: the address can hold a token.
  const repository = /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?\s*$/.exec(stdout ?? "")?.[1]
  if (repository === undefined) return []
  return ["--var", `ARUVI_SOURCE:${repository} ${branch} ${existsSync(join(copy, ".github/workflows/update.yml")) ? "on" : "off"}`]
}

const TOKEN_USED = 100312

/**
 * Wrangler sends an upload again when the connection drops, but its token only works once. If Cloudflare
 * had already taken the first one, only a whole new deploy gets another token.
 */
const wranglerDeploy = async (args: ReadonlyArray<string>, cwd: string, exec: Run) => {
  // Cloudflare's builds may name a file or folder of their own to read afterwards, so this stays in it.
  const output = process.env["WRANGLER_OUTPUT_FILE_PATH"]
    ?? join(process.env["WRANGLER_OUTPUT_FILE_DIRECTORY"] ?? await mkdtemp(join(tmpdir(), "aruvi-deploy-")), `wrangler-output-${randomUUID()}.json`)
  const start = () => exec(["npx", "wrangler", "deploy", ...args], cwd, { WRANGLER_OUTPUT_FILE_PATH: output })
  try {
    start()
  } catch (error) {
    const last = (await readFile(output, "utf8").catch(() => "")).trim().split("\n").at(-1)
    const { type, code } = JSON.parse(last || "{}") as { readonly type?: string; readonly code?: number }
    if (type !== "command-failed" || code !== TOKEN_USED) throw error
    console.log("The connection to Cloudflare dropped during the upload. Trying once more.")
    start()
  }
}

interface Options {
  readonly copy?: string | undefined
  readonly run?: Run
  readonly get?: typeof download
}

const pinnedRelease = async (root: string, { copy }: Options) => {
  // A release that was handed a copy is the one to deploy, so it never looks further.
  if (copy !== undefined || !existsSync(join(root, PINNED))) return undefined
  const own = await readJson<{ readonly version: string }>(join(root, "package.json"))
  const pinned = await readJson<Pinned>(join(root, PINNED))
  return isNewer(pinned.version, own.version) ? pinned : undefined
}

const inRelease = async (release: string, args: ReadonlyArray<string>, exec: Run, env?: Record<string, string>) => {
  const { packageManager } = await readJson<{ readonly packageManager: string }>(join(release, "package.json"))
  exec(["npx", "--yes", packageManager.split("+")[0]!, ...args], release, env)
}

const isBuilt = (dir: string) => existsSync(join(dir, "apps/web/dist/index.html"))

export const build = async (root: string, options: Options = {}) => {
  const exec = options.run ?? run
  const pinned = await pinnedRelease(root, options)
  if (pinned === undefined) return exec(["node", "apps/web/scripts/build.ts"], root)
  console.log(`This copy is on Aruvi ${pinned.version}.`)
  const release = await fetchRelease(pinned, options.get)
  await inRelease(release, ["install", "--frozen-lockfile"], exec)
  await inRelease(release, ["run", "build"], exec, { ARUVI_COPY: root })
}

export const deploy = async (root: string, args: ReadonlyArray<string>, options: Options = {}) => {
  const exec = options.run ?? run
  const pinned = await pinnedRelease(root, options)
  // Whoever clears the build command still gets a whole deploy.
  if (!isBuilt(pinned === undefined ? root : releaseDir(pinned))) await build(root, options)
  if (pinned !== undefined) return inRelease(releaseDir(pinned), ["run", "deploy", ...args], exec, { ARUVI_COPY: root })
  const config: Array<string> = []
  if (options.copy !== undefined) {
    const { unstable_readConfig } = await import("wrangler")
    const file = ["wrangler.jsonc", "wrangler.json", "wrangler.toml"].map((name) => join(options.copy!, name)).find(existsSync)
    const merged = mergeConfig(await readOwnConfig(root), file === undefined ? {} : unstable_readConfig({ config: file }) as Config)
    await writeFile(join(root, "wrangler.copy.json"), JSON.stringify(merged, null, 2))
    config.push("--config", "wrangler.copy.json")
  }
  await wranglerDeploy([...config, ...sourceVar(options.copy ?? root), ...args], root, exec)
}

if (import.meta.main) {
  const root = join(import.meta.dirname, "../..")
  const [command, ...args] = process.argv.slice(2)
  const copy = process.env["ARUVI_COPY"]
  await (command === "build" ? build(root, { copy }) : deploy(root, args, { copy }))
}
