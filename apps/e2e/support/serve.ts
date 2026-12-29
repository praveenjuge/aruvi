/**
 * Starts one Aruvi for a target on the port the runner picked, on a fresh
 * data directory that goes away with it. `ARUVI_E2E_BINARY` runs a compiled
 * binary in place of the CLI from source, and `ARUVI_E2E_WORKER=1` runs the
 * Worker on Cloudflare's local runtime.
 */
import { spawn } from "node:child_process"
import * as NodeFs from "node:fs"
import * as NodeOs from "node:os"
import * as NodePath from "node:path"
import { setupPassword } from "./aruvi.ts"

const root = NodePath.resolve(import.meta.dirname, "../../..")
const port = process.env.PORT ?? "4100"
// A test that looks inside the data directory makes it and passes it in.
const dataDir = process.env.ARUVI_E2E_DATA_DIR || NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "aruvi-e2e-"))
const binary = process.env.ARUVI_E2E_BINARY
const worker = process.env.ARUVI_E2E_WORKER === "1"
const [command, args] = worker
  ? ["node", [
    "node_modules/wrangler/bin/wrangler.js", "dev", "--local", "--var", `ARUVI_REACH_PRIVATE_NETWORKS:${process.env.ARUVI_REACH_PRIVATE_NETWORKS ?? "off"}`, "--var", "ARUVI_SOURCE:someone/my-links main off", "--ip", "127.0.0.1", "--port", port, "--inspector-port", "0",
    "--persist-to", dataDir, "--var", `SETUP_PASSWORD:${setupPassword}`, "--show-interactive-dev-session=false", "--log-level", "warn"
  ]]
  : binary === undefined || binary === ""
  ? ["bun", ["apps/cli/src/main.ts", "serve"]]
  : [NodePath.resolve(root, binary), ["serve"]]

const server = spawn(command, args, {
  cwd: root,
  env: { ...process.env, ARUVI_DATA_DIR: dataDir, ARUVI_PUBLIC_URL: `http://127.0.0.1:${port}`, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" },
  stdio: "inherit"
})
// An open live-update stream keeps Aruvi waiting, so a test server gets two seconds to stop.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.kill(signal)
    setTimeout(() => server.kill("SIGKILL"), 2000).unref()
  })
}
server.on("exit", (code, signal) => {
  NodeFs.rmSync(dataDir, { recursive: true, force: true })
  process.exit(code ?? (signal === null ? 0 : 1))
})
