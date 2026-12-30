import { defineConfig } from "vitest/config"

const project = (name: string, dir: string) => ({ test: { name, dir, include: ["test/**/*.test.ts"] } })

export default defineConfig({
  test: {
    projects: [project("cli", "apps/cli"), project("scripts", "tooling/scripts"), "packages/core", "apps/worker"]
  }
})
