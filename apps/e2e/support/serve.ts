/**
 * Starts one Aruvi for a target on the port the runner picked: the Worker in
 * Cloudflare's local runtime, on a fresh data directory that goes away with it.
 */
import { spawn } from "node:child_process"
import * as NodeFs from "node:fs"
import * as NodeOs from "node:os"
import * as NodePath from "node:path"
import { localAruvi } from "../../../tooling/scripts/local.ts"
import { bundleDir, root } from "./aruvi.ts"

const dataDir = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "aruvi-e2e-"))
const [command, args, options] = localAruvi(root, {
  port: process.env.PORT ?? "4100",
  dataDir,
  source: "someone/my-links main off",
  ...(process.env.EMAIL_FROM === undefined ? {} : { emailFrom: process.env.EMAIL_FROM }),
  bundle: NodePath.join(bundleDir, "index.js")
})
const server = spawn(command, args, { ...options, stdio: "inherit" })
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
