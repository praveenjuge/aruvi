import { cloudflareTest } from "@cloudflare/vitest-plugin"
import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"
import { markdownOptimizer } from "../../packages/core/vitest.config.ts"

/** The Worker as it's deployed, inside Cloudflare's own runtime. Runs on Node. */
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [cloudflareTest({ wrangler: { configPath: "../../wrangler.jsonc" }, remoteBindings: false, miniflare: { bindings: { ADMIN_EMAIL: "owner@example.com", EMAIL_FROM: "aruvi@example.com" } } })],
  // The first request loads the whole app, which takes a while from source.
  test: { name: "worker", globalSetup: "../../tooling/scripts/local.ts", hookTimeout: 60_000, include: ["test/**/*.test.ts"], deps: { optimizer: markdownOptimizer("@aruvi/core > defuddle/node") } }
})
