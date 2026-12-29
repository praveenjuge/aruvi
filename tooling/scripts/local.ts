import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

/** The setup password of an Aruvi that runs on this machine. */
export const localSetupPassword = "local-setup-password"

export interface LocalOptions {
  readonly port: number | string
  /** Where its database and files go. */
  readonly dataDir: string
  /** The web build to serve, when it isn't the released one in `apps/web/dist`. */
  readonly webDir?: string
  readonly source?: string
  /** A Worker that `bundleWorker` made, for starting many of them without bundling each time. */
  readonly bundle?: string
}

const wranglerIn = (root: string) => join(root, "node_modules/wrangler/bin/wrangler.js")

/** Vitest calls this before the Worker's tests: the Worker serves the web build, so there has to be one. */
export const setup = () => {
  const web = join(import.meta.dirname, "../../apps/web")
  if (!existsSync(join(web, "dist/index.html"))) execFileSync("node", [join(web, "scripts/build.ts")], { stdio: "inherit" })
}

/**
 * Bundles the Worker into `dir` once. Bundling takes over a gigabyte of memory
 * for a moment, which adds up when tests start a few at a time.
 */
export const bundleWorker = (root: string, dir: string) => {
  const { status } = spawnSync("node", [wranglerIn(root), "deploy", "--dry-run", "--outdir", dir], { cwd: root, stdio: ["ignore", "ignore", "inherit"] })
  if (status !== 0) throw new Error("Couldn't bundle the Worker.")
  // Wrangler would read the source map each time too.
  const file = join(dir, "index.js")
  rmSync(`${file}.map`, { force: true })
  writeFileSync(file, readFileSync(file, "utf8").replace(/^\/\/# sourceMappingURL=.*$/m, ""))
  return file
}

/**
 * How to run Aruvi on this machine: the Worker in Cloudflare's own runtime,
 * with no account and nothing leaving the machine. Gives what `spawn` takes.
 */
export const localAruvi = (root: string, { port, dataDir, webDir, source, bundle }: LocalOptions) => {
  const args = [
    wranglerIn(root), "dev", ...(bundle === undefined ? [] : [bundle, "--no-bundle"]), "--config", "wrangler.jsonc", "--local",
    "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", "0", "--persist-to", dataDir,
    "--show-interactive-dev-session=false", "--log-level", "warn",
    "--var", `SETUP_PASSWORD:${localSetupPassword}`,
    ...(source === undefined ? [] : ["--var", `ARUVI_SOURCE:${source}`]),
    ...(webDir === undefined ? [] : ["--assets", webDir])
  ]
  const env = { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" }
  return ["node", args, { cwd: root, env }] as const
}
