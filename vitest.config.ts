import { defineConfig } from "vitest/config"

/** One project per workspace with tests, so `pnpm test --project core` runs just that one. */
const project = (name: string, dir: string) => ({ test: { name, dir, include: ["test/**/*.test.ts"] } })

export default defineConfig({
  test: {
    projects: [project("cli", "apps/cli"), project("scripts", "tooling/scripts"), "packages/core", "apps/worker"]
  }
})
