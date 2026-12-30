import { type Browser, chromium, type Page } from "@playwright/test"
import { spawnSync } from "node:child_process"
import * as NodePath from "node:path"
import { serveDemo } from "../../demo/scripts/serve.ts"

const root = NodePath.resolve(import.meta.dirname, "../../..")
export const publicDir = NodePath.join(root, "apps/docs/public")
export const out = NodePath.join(publicDir, "screenshots")

export interface Sample {
  readonly browser: Browser
  readonly page: Page
  /** Opens a page of the app with the library as it was, without what only the demo has. */
  readonly open: (path?: string) => Promise<void>
}

/** Saves a note the way an agent does. */
export const saveAsAgent = (page: Page, note: { readonly note: string; readonly tags: ReadonlyArray<string>; readonly reason: string }) =>
  page.evaluate(async (note) => {
    const response = await fetch("/api/v1/items/notes", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer agent" }, body: JSON.stringify(note) })
    if (!response.ok) throw new Error(`The agent couldn't save: ${response.status} ${await response.text()}`)
  }, note)

/** Opens the demo's library, built from the source as it is now. */
export const withSampleLibrary = async (
  { width, height, scale }: { readonly width: number; readonly height: number; readonly scale: number },
  use: (sample: Sample) => Promise<void>
) => {
  if (spawnSync("node", ["apps/demo/scripts/build.ts", "--without-welcome"], { cwd: root, stdio: "inherit" }).status !== 0) throw new Error("Couldn't build the demo.")
  const server = await serveDemo()
  const executablePath = process.env.CHROMIUM_PATH
  const browser = await chromium.launch(executablePath === undefined ? {} : { executablePath })
  try {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale })
    const open = async (path = "") => {
      await page.goto(`${server.at}/demo${path}`)
      await page.addStyleTag({ content: ".demo-bar { display: none; } :root:root { --demo-bar: 0px; }" })
      await page.getByRole("heading", { level: 1 }).first().waitFor({ state: "attached" })
      await settled(page)
    }
    await use({ browser, page, open })
  } finally {
    await browser.close()
    server.close()
  }
}

/** Waits for every picture in view, and fails if one is broken. */
export const settled = async (page: Page) => {
  await page.waitForLoadState("networkidle")
  await page.evaluate(() => document.fonts.ready)
  const broken = await page.evaluate(async () => {
    const inView = [...document.images].filter((image) => image.getBoundingClientRect().top < innerHeight)
    const loaded = await Promise.all(inView.map((image) => image.decode().then(() => undefined, () => image.currentSrc)))
    return loaded.filter((src) => src !== undefined)
  })
  if (broken.length > 0) throw new Error(`Pictures didn't load: ${broken.join(", ")}`)
  await page.waitForTimeout(300)
}
