/** Builds the web app and starts the server on a fresh data directory for the browser tests. */
import * as NodeFs from "node:fs"
import * as NodeOs from "node:os"
import * as NodePath from "node:path"

const root = NodePath.resolve(import.meta.dir, "..")
const dataDir = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "aruvi-e2e-"))

const build = Bun.spawnSync(["bun", "run", "apps/web/build.ts"], { cwd: root, stdout: "inherit", stderr: "inherit" })
if (build.exitCode !== 0) process.exit(1)

const server = Bun.spawn(["bun", "apps/server/src/main.ts"], {
  cwd: root,
  env: { ...process.env, ARUVI_DATA_DIR: dataDir },
  stdout: "inherit",
  stderr: "inherit"
})

const stop = () => {
  server.kill()
  NodeFs.rmSync(dataDir, { recursive: true, force: true })
  process.exit(0)
}
process.on("SIGINT", stop)
process.on("SIGTERM", stop)
await server.exited
