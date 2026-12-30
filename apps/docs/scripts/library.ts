/** A real Aruvi with a small library in it, for the README's pictures and its recording. */
import { type Browser, chromium, type Page } from "@playwright/test"
import * as NodeFs from "node:fs"
import * as NodeOs from "node:os"
import * as NodePath from "node:path"
import { spawn, spawnSync } from "node:child_process"
import { setTimeout as sleep } from "node:timers/promises"
import { createAccount, localAruvi, localPassword } from "../../../tooling/scripts/local.ts"

export const root = NodePath.resolve(import.meta.dirname, "../../..")
export const out = NodePath.join(root, "apps/docs/public/screenshots")

export interface Sample {
  readonly browser: Browser
  readonly page: Page
  readonly origin: string
}

/** Builds the web app, starts Aruvi on a fresh data directory, fills its library, and cleans up after `use`. */
export const withSampleLibrary = async (
  { port, width, height, scale }: { readonly port: number; readonly width: number; readonly height: number; readonly scale: number },
  use: (sample: Sample) => Promise<void>
) => {
  const origin = `http://localhost:${port}`
  const dataDir = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "aruvi-shots-"))
  NodeFs.mkdirSync(out, { recursive: true })

  if (spawnSync("node", ["apps/web/scripts/build.ts"], { cwd: root, stdio: "inherit" }).status !== 0) {
    throw new Error("Couldn't build the web app.")
  }
  const [command, args, options] = localAruvi(root, { port, dataDir, adminEmail: "me@example.com" })
  const server = spawn(command, args, { ...options, stdio: ["ignore", "ignore", "inherit"] })
  for (let i = 0; i < 60; i++) {
    if (await fetch(`${origin}/api/v1/session`).then(() => true, () => false)) break
    await sleep(250)
  }

  let browser: Browser | undefined
  try {
    // CHROMIUM_PATH is for machines that come with another Chromium than Playwright's.
    const executablePath = process.env.CHROMIUM_PATH
    browser = await chromium.launch(executablePath === undefined ? {} : { executablePath })
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale })
    const page = await context.newPage()
    await createAccount(origin, "me@example.com", localPassword)
    await page.goto(`${origin}/login`)
    await page.getByLabel("Email").fill("me@example.com")
    await page.getByLabel("Password", { exact: true }).fill(localPassword)
    await page.getByRole("button", { name: "Sign in", exact: true }).click()
    await page.getByRole("heading", { level: 1, name: "Everything" }).waitFor()

    const api = async (path: string, data: unknown) => {
      const response = await page.request.post(`${origin}${path}`, { headers: { origin }, data })
      if (!response.ok()) throw new Error(`${path}: ${response.status()} ${await response.text()}`)
      return response.json()
    }
    const folder = async (name: string, parentId?: string) => (await api("/api/v1/folders", { name, parentId })).folder.id as string
    const design = await folder("Design")
    const typeFolder = await folder("Type", design)
    const reading = await folder("Reading")
    await folder("Recipes")

    const links: Array<[string, Array<string>, string?]> = [
      ["https://vite.dev/guide/", ["tools", "javascript"]],
      ["https://effect.website/docs", ["typescript", "tools"]],
      ["https://www.w3.org/WAI/standards-guidelines/wcag/", ["accessibility"], design],
      ["https://en.wikipedia.org/wiki/Waterfall", ["nature"], reading],
      ["https://sqlite.org/fts5.html", ["databases", "search"]],
      ["https://fonts.google.com/knowledge", ["type"], typeFolder],
      ["https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_grid_layout", ["css", "layout"], design],
      ["https://modelcontextprotocol.io/specification/2025-11-25", ["agents", "mcp"]]
    ]
    for (const [url, tags, folderId] of links) await api("/api/v1/items/links", { url, tags, folderId })
    await api("/api/v1/items/notes", {
      note: "# Dosa batter\n\nSoak 3 cups rice and 1 cup urad dal for 6 hours. Grind smooth, add salt, and leave it overnight to ferment.\n\n- A pinch of fenugreek helps it rise\n- Thin it with water before each dosa",
      tags: ["food"]
    })
    await api("/api/v1/items/notes", {
      note: "# Reading list for the trip\n\n1. The Overstory\n2. A Pattern Language\n3. Ponniyin Selvan, part one",
      tags: ["books"],
      folderId: reading
    })

    // Let pages be fetched and read.
    await page.waitForTimeout(12_000)
    await use({ browser, page, origin })
  } finally {
    await browser?.close()
    server.kill()
    NodeFs.rmSync(dataDir, { recursive: true, force: true })
  }
}
