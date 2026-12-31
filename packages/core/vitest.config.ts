import { cloudflareTest } from "@cloudflare/vitest-plugin"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { defineConfig } from "vitest/config"
import { fileURLToPath } from "node:url"

const require = createRequire(import.meta.url)
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

const turndown = require.resolve("turndown/lib/turndown.es.js")
const domino = here("./src/extract/MarkdownParser.ts")

const markdownParser = {
  name: `aruvi-markdown-parser-${createHash("sha256").update(readFileSync(domino)).digest("hex").slice(0, 8)}`,
  resolveId: (id: string) => id === "turndown" ? turndown : id === "@mixmark-io/domino" ? domino : null
}

export const markdownOptimizer = (defuddle: string) => ({ ssr: { enabled: true, include: [defuddle], rolldownOptions: { plugins: [markdownParser] } } })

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
      { find: /^effect-vitest$/, replacement: require.resolve("@effect/vitest") }
    ]
  },
  test: { name: "core", testTimeout: 30_000, include: ["test/**/*.test.ts"], isolate: false, deps: { optimizer: markdownOptimizer("defuddle/node") } }
})
