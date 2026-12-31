import { defineConfig } from "vitest/config"

/** Only a test that hangs takes this long. Vitest's own five seconds are too few on a busy machine. */
const testTimeout = 30_000
const project = (name: string, dir: string) => ({ test: { name, dir, testTimeout, include: ["test/**/*.test.ts"] } })

export default defineConfig({
  test: {
    projects: [project("cli", "apps/cli"), project("scripts", "tooling/scripts"), "packages/core", "apps/worker"]
  }
})
