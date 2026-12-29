import { web } from "@e2e-dev/web"
import { defineConfig, defineService } from "e2e"
import { defineEngine } from "e2e/engine"
import { execFileSync } from "node:child_process"
import * as NodePath from "node:path"
import { aiProvider } from "./support/ai.ts"

const ci = !!process.env.CI

/** Builds the web app once for every server, unless the tests run against a compiled binary. */
const webBuild = defineService({
  async *start() {
    if (!process.env.ARUVI_E2E_BINARY) {
      execFileSync("bun", ["run", "apps/web/scripts/build.ts"], { cwd: NodePath.resolve(import.meta.dirname, "../.."), stdio: "inherit" })
    }
    yield {}
  }
})

/** Each target gets its own Aruvi on a free port, on a fresh data directory. */
const aruvi = {
  url: "http://127.0.0.1:0",
  readyUrl: "http://127.0.0.1:{port}/health",
  command: {
    executable: "bun",
    args: ["support/serve.ts"],
    env: { PORT: "{port}", ARUVI_E2E_BINARY: process.env.ARUVI_E2E_BINARY ?? "", ARUVI_E2E_WORKER: process.env.ARUVI_E2E_WORKER ?? "" },
    log: ".e2e/logs/aruvi.log"
  }
}

/** Drives nothing, so REST, MCP and CLI tests run without opening a browser. */
const none = defineEngine({ name: "none", version: "1.0.0", spiVersion: 1, platform: "none" })

export default defineConfig({
  services: { webBuild, ai: aiProvider },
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
