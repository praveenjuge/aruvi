import { web } from "@e2e-dev/web"
import { defineConfig, defineService } from "e2e"
import { defineEngine } from "e2e/engine"
import { execFileSync } from "node:child_process"
import { bundleWorker } from "../../tooling/scripts/local.ts"
import { bundleDir, root } from "./support/aruvi.ts"

const ci = !!process.env.CI

/** Builds the web app, the `aruvi` command as npm has it, and the Worker, once for every server. */
const aruviBuild = defineService({
  async *start() {
    for (const app of ["web", "cli"]) execFileSync("node", [`apps/${app}/scripts/build.ts`], { cwd: root, stdio: "inherit" })
    bundleWorker(root, bundleDir)
    yield {}
  }
})

/** Each target gets its own Aruvi on a free port, on a fresh data directory. */
const aruvi = {
  url: "http://127.0.0.1:0",
  readyUrl: "http://127.0.0.1:{port}/health",
  command: {
    executable: "node",
    args: ["support/serve.ts"],
    env: { PORT: "{port}" },
    log: ".e2e/logs/aruvi.log"
  }
}

/** Drives nothing, so REST, MCP and CLI tests run without opening a browser. */
const none = defineEngine({ name: "none", version: "1.0.0", spiVersion: 1, platform: "none" })

export default defineConfig({
  services: { aruviBuild },
  targets: [
    { name: "desktop", engine: web(), app: aruvi },
    { name: "api", engine: none, app: aruvi }
  ],
  fullyParallel: true,
  // Tests mostly wait on Aruvi and Chromium, so one worker per CPU keeps them all busy.
  workers: Math.max(2, navigator.hardwareConcurrency),
  timeout: 60_000,
  actionTimeout: 10_000,
  assertionTimeout: 10_000,
  reporters: ci ? ["list", "junit"] : ["list"]
})
