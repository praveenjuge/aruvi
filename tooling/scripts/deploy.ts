import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { isNewer, type Pinned, PINNED, SOURCE } from "./releases.ts"

/**
 * Puts Aruvi on Cloudflare: `bun run deploy`, which is also what Cloudflare
 * runs for a copy made with the deploy button. Anything after it goes to
 * `wrangler deploy`, such as `--dry-run`.
 *
 * A copy that has moved to a newer release fetches that release and hands over
 * to its own deploy command, with `ARUVI_COPY` saying where the copy is. So
 * the only parts that can't change once a copy is made are the ones that fetch.
 */
const readJson = async <A>(file: string) => JSON.parse(await readFile(file, "utf8")) as A

export type Run = (command: ReadonlyArray<string>, cwd: string, env?: Record<string, string>) => void

export const run: Run = ([command, ...args], cwd, env = {}) => {
  const { status, error } = spawnSync(command!, args, { cwd, stdio: "inherit", env: { ...process.env, ...env } })
  if (error !== undefined) throw error
  if (status !== 0) throw new Error(`${command} ${args.join(" ")} stopped with ${status}.`)
}

const download = async (version: string) => {
  const response = await fetch(`https://github.com/praveenjuge/aruvi/releases/download/v${version}/${SOURCE}`)
  if (!response.ok) throw new Error(`Aruvi ${version} couldn't be downloaded (${response.status}).`)
  return new Uint8Array(await response.arrayBuffer())
}

/** Fetches the release a copy is on, checks that it's the one that was picked, and unpacks it. */
export const fetchRelease = async (pinned: Pinned, get = download) => {
  const archive = await get(pinned.version)
  if (createHash("sha256").update(archive).digest("hex") !== pinned.sha256) {
    throw new Error(`Aruvi ${pinned.version} isn't the file that was released, so it wasn't deployed.`)
  }
  const dir = await mkdtemp(join(tmpdir(), "aruvi-release-"))
  const file = join(dir, SOURCE)
  await writeFile(file, archive)
  run(["tar", "-xzf", file, "-C", dir, "--strip-components=1"], dir)
  return dir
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

export const deploy = async (root: string, args: ReadonlyArray<string>, options: { readonly copy?: string | undefined; readonly run?: Run; readonly get?: typeof download } = {}) => {
  const exec = options.run ?? run
  const own = await readJson<{ readonly version: string }>(join(root, "package.json"))
  // A release that was handed a copy is the one to deploy, so it never looks further.
  if (options.copy === undefined && existsSync(join(root, PINNED))) {
    const pinned = await readJson<Pinned>(join(root, PINNED))
    if (isNewer(pinned.version, own.version)) {
      console.log(`This copy is on Aruvi ${pinned.version}.`)
      const release = await fetchRelease(pinned, options.get)
      const { packageManager } = await readJson<{ readonly packageManager: string }>(join(release, "package.json"))
      const manager = ["npx", "--yes", packageManager.split("+")[0]!]
      exec([...manager, "install", "--frozen-lockfile"], release)
      return exec([...manager, "run", "deploy", ...args], release, { ARUVI_COPY: root })
    }
  }
  const config: Array<string> = []
  if (options.copy !== undefined) {
    const { unstable_readConfig } = await import("wrangler")
    const file = ["wrangler.jsonc", "wrangler.json", "wrangler.toml"].map((name) => join(options.copy!, name)).find(existsSync)
    const merged = mergeConfig(await readOwnConfig(root), file === undefined ? {} : unstable_readConfig({ config: file }) as Config)
    await writeFile(join(root, "wrangler.copy.json"), JSON.stringify(merged, null, 2))
    config.push("--config", "wrangler.copy.json")
  }
  exec(["bun", "run", "apps/web/scripts/build.ts"], root)
  exec(["npx", "wrangler", "deploy", ...config, ...args], root)
}

if (import.meta.main) await deploy(join(import.meta.dirname, "../.."), process.argv.slice(2), { copy: process.env["ARUVI_COPY"] })
