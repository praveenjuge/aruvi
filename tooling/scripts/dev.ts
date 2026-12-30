/**
 * Runs Aruvi for development, rebuilding as files change: the app on :4100
 * and the Effect UI devtools on :4774. The library stays in `.data` between runs.
 *
 *   pnpm dev
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process"
import { join } from "node:path"
import { localAdminEmail, localAruvi } from "./local.ts"

const root = join(import.meta.dirname, "../..")
const port = process.env.PORT ?? "4100"
const webBuild = ["apps/web/scripts/build.ts", "--dev"]

// Aruvi needs a web build to serve before it starts.
const first = spawnSync("node", webBuild, { cwd: root, stdio: "inherit" })
if (first.status !== 0) process.exit(first.status ?? 1)

const [command, args, options] = localAruvi(root, { port, dataDir: join(root, ".data"), webDir: "apps/web/dist-dev" })
const running: ReadonlyArray<ChildProcess> = [
  spawn("node", [...webBuild, "--watch"], { cwd: root, stdio: "inherit" }),
  spawn("pnpm", ["--dir", "apps/web", "devtools"], { cwd: root, stdio: "inherit" }),
  spawn(command, args, { ...options, stdio: "inherit" })
]
console.log(`Aruvi is starting on http://localhost:${port}. The admin is ${localAdminEmail}. Emails stay here: see them on http://localhost:${port}/cdn-cgi/explorer, or run \`pnpm seed\` for an account.`)

const stop = () => running.forEach((child) => child.kill())
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, stop)
running.at(-1)!.on("exit", (code) => {
  stop()
  process.exitCode = code ?? 0
})
