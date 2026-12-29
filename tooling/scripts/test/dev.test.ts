import { spawn } from "node:child_process"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"

const web = join(import.meta.dirname, "../../../apps/web")

// `pnpm dev` starts the app and this watcher together, on a build made just before.
it("watching for changes leaves the build that's being served in place", async () => {
  const page = join(web, "dist-dev/index.html")
  if (!existsSync(page)) {
    mkdirSync(join(web, "dist-dev"), { recursive: true })
    writeFileSync(page, "")
  }
  const watcher = spawn("node", ["scripts/build.ts", "--dev", "--watch"], { cwd: web })
  try {
    let said = ""
    watcher.stdout.on("data", (text) => said += text)
    while (said === "") {
      expect(existsSync(page)).toBe(true)
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    expect(said).toContain("web: watching")
  } finally {
    watcher.kill()
  }
}, 30_000)
