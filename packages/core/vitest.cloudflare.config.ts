import { cloudflareTest } from "@cloudflare/vitest-plugin"
import { createRequire } from "node:module"
import { defineConfig } from "vitest/config"
import { fileURLToPath } from "node:url"

const require = createRequire(import.meta.url)
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/** Turndown picks its browser build here, which needs a `document`. Its module build brings its own parser. */
const turndown = require.resolve("turndown/lib/turndown.es.js")
const domino = require.resolve("@mixmark-io/domino")

const markdownParser = {
  name: "aruvi-markdown-parser",
  resolveId: (id: string) => id === "turndown" ? turndown : id === "@mixmark-io/domino" ? domino : null
}

/** Bundles Defuddle with that parser before a test loads it. Other packages reach it through `@aruvi/core`. */
export const markdownOptimizer = (defuddle: string) => ({ ssr: { enabled: true, include: [defuddle], rolldownOptions: { plugins: [markdownParser] } } })

/** The core tests again, inside Cloudflare's own runtime with a Durable Object's SQLite. Runs on Node. */
export default defineConfig({
  root: here("."),
  plugins: [
    cloudflareTest({
      main: "./test/cloudflare/worker.ts",
      miniflare: {
        compatibilityDate: "2026-12-01",
        compatibilityFlags: ["nodejs_compat"],
        durableObjects: { TEST_OBJECT: { className: "TestObject", useSQLite: true } },
        r2Buckets: ["FILES"]
      }
    })
  ],
  resolve: {
    alias: [
      { find: /^@effect\/vitest$/, replacement: here("./test/cloudflare/vitest.ts") },
      { find: /^effect-vitest$/, replacement: require.resolve("@effect/vitest") },
      { find: /^\.\/FakeServer\.ts$/, replacement: here("./test/cloudflare/FakeServer.ts") }
    ]
  },
  test: { name: "cloudflare", include: ["test/**/*.test.ts"], isolate: false, deps: { optimizer: markdownOptimizer("defuddle/node") } }
})
