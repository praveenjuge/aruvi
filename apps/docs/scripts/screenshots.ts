/**
 * Takes the README screenshots from the real app: starts Aruvi on a fresh
 * data directory, fills a small library, and saves PNGs to apps/docs/public/screenshots.
 *
 *   pnpm --dir apps/docs screenshots
 */
import { chromium, type Page } from "@playwright/test"
import * as NodeFs from "node:fs"
import * as NodeOs from "node:os"
import * as NodePath from "node:path"
import { spawn, spawnSync } from "node:child_process"
import { setTimeout as sleep } from "node:timers/promises"
import { localAruvi, localSetupPassword } from "../../../tooling/scripts/local.ts"

const root = NodePath.resolve(import.meta.dirname, "../../..")
const out = NodePath.join(root, "apps/docs/public/screenshots")
const port = 4190
const origin = `http://localhost:${port}`
const dataDir = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "aruvi-shots-"))
NodeFs.mkdirSync(out, { recursive: true })

if (spawnSync("node", ["apps/web/scripts/build.ts"], { cwd: root, stdio: "inherit" }).status !== 0) {
  process.exit(1)
}
const [command, args, options] = localAruvi(root, { port, dataDir })
const server = spawn(command, args, { ...options, stdio: ["ignore", "ignore", "inherit"] })
for (let i = 0; i < 60; i++) {
  if (await fetch(`${origin}/api/v1/session`).then(() => true, () => false)) break
  await sleep(250)
}

const browser = await chromium.launch()
try {
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, deviceScaleFactor: 2 })
  const page = await context.newPage()
  await page.goto(`${origin}/signup`)
  await page.getByLabel("Setup password").fill(localSetupPassword)
  await page.getByLabel("Email").fill("me@example.com")
  await page.getByLabel("Password", { exact: true }).fill("a-long-password-here")
  await page.getByRole("button", { name: "Create account" }).click()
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

  // Let pages be fetched and read before taking pictures.
  await page.waitForTimeout(12_000)
  const shot = (name: string) => page.screenshot({ path: NodePath.join(out, `${name}.png`) })

  await page.goto(origin)
  await page.getByText("Dosa batter").first().waitFor()
  await page.waitForTimeout(800)
  await shot("library")

  await page.keyboard.press("ControlOrMeta+k")
  await page.getByRole("dialog").waitFor()
  await page.keyboard.type("design")
  await page.waitForTimeout(600)
  await shot("command-palette")
  await page.keyboard.press("Escape")

  await page.getByRole("link", { name: "Dosa batter" }).first().click()
  await page.getByRole("heading", { level: 1, name: "Dosa batter" }).waitFor()
  await page.waitForTimeout(500)
  await shot("note")

  await page.emulateMedia({ colorScheme: "dark" })
  await page.goto(origin)
  await page.getByText("Dosa batter").first().waitFor()
  await page.waitForTimeout(800)
  await shot("library-dark")

  await page.goto(`${origin}/activity`)
  await page.waitForTimeout(800)
  await shot("activity-dark")

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, storageState: await context.storageState() })
  const phonePage: Page = await phone.newPage()
  await phonePage.goto(origin)
  await phonePage.getByText("Dosa batter").first().waitFor()
  await phonePage.waitForTimeout(800)
  await phonePage.screenshot({ path: NodePath.join(out, "phone.png") })
  console.log(`Saved screenshots to ${out}`)
} finally {
  await browser.close()
  server.kill()
  NodeFs.rmSync(dataDir, { recursive: true, force: true })
}
