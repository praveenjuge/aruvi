import { defineConfig } from "vitest/config"

/** One project per workspace with tests, so `vitest --project core` runs just that one. */
const project = (name: string, dir: string) => ({ test: { name, dir, include: ["test/**/*.test.ts"] } })

export default defineConfig({
  test: {
    projects: [project("core", "packages/core"), project("server", "apps/server"), project("cli", "apps/cli"), project("web", "apps/web")]
  }
})
