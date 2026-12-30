import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type BrowserContext, chromium, type Page, type Worker } from "@playwright/test"
import { bundleWorker, setup } from "../../tooling/scripts/local.ts"
import { admin, bundleDir, type Person, root, startAruvi } from "../e2e/support/aruvi.ts"

export interface TestChrome {
  readonly tabs: { query(query: object): Promise<Array<object>> }
  readonly contextMenus: { readonly onClicked: { dispatch(click: object, tab: object): void } }
  readonly bookmarks: { create(bookmark: object): Promise<unknown> }
}

interface Running {
  readonly person: Person
  readonly context: BrowserContext
  /** The address of the page to save, open in a tab of its own. */
  readonly page: string
  readonly background: Worker
  /**
   * Playwright can't reach the real popup, so this opens its page in a tab,
   * with the tab it would have been opened on as the active one.
   */
  readonly openPopup: () => Promise<Page>
}

/** Runs the built extension in Chromium, beside a page to save and an Aruvi whose admin is signed in. */
export const withExtension = async (html: string, run: (running: Running) => Promise<void>, options: { deviceScaleFactor?: number } = {}) => {
  const site = createServer((_, response) => {
    response.setHeader("content-type", "text/html; charset=utf-8")
    response.end(html)
  })
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve))
  // The page is on `localhost` and Aruvi on `127.0.0.1`, so access to one isn't access to the other.
  const page = `http://localhost:${(site.address() as AddressInfo).port}/page`

  const temporary = mkdtempSync(join(tmpdir(), "aruvi-extension-"))
  const extension = join(temporary, "extension")
  cpSync(join(import.meta.dirname, "dist/chromium"), extension, { recursive: true })
  // Only a person can click the toolbar, which grants `activeTab`, or allow bookmarks.
  const manifestFile = join(extension, "manifest.json")
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"))
  writeFileSync(manifestFile, JSON.stringify({ ...manifest, permissions: [...manifest.permissions, "bookmarks"], host_permissions: ["http://localhost/*"] }))

  setup()
  if (!existsSync(join(bundleDir, "index.js"))) bundleWorker(root, bundleDir)
  const aruvi = await startAruvi()
  const context = await chromium.launchPersistentContext(join(temporary, "profile"), {
    channel: "chromium",
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    ...options
  })
  const wrong: Array<string> = []
  try {
    const person = await admin(aruvi.origin)
    await context.addCookies(person.cookies.map((cookie) => ({ ...cookie, url: aruvi.origin })))
    await (await context.newPage()).goto(page)
    const background = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker")
    const openPopup = async () => {
      const popup = await context.newPage()
      popup.setDefaultTimeout(10_000)
      await popup.setViewportSize({ width: 352, height: 800 })
      await popup.addInitScript((url) => {
        const { tabs } = (globalThis as unknown as { chrome: { tabs: { query: TestChrome["tabs"]["query"] } } }).chrome
        const query = tabs.query.bind(tabs)
        tabs.query = () => query({ url })
      }, page)
      popup.on("pageerror", (error) => wrong.push(error.message))
      popup.on("console", (message) => message.type() === "error" && wrong.push(message.text()))
      await popup.goto(background.url().replace("background.js", "popup.html"))
      return popup
    }
    await run({ person, context, page, background, openPopup })
  } catch (error) {
    if (wrong.length > 0) console.error(wrong.join("\n"))
    throw error
  } finally {
    await context.close()
    await aruvi.stop()
    site.close()
    rmSync(temporary, { recursive: true, force: true })
  }
  if (wrong.length > 0) throw new Error(`The popup had errors:\n${wrong.join("\n")}`)
}

/** Signs the extension in from its popup, and answers the tab that opens. Aruvi then has the page. */
export const connect = async ({ context, openPopup, person }: Running) => {
  const popup = await openPopup()
  await popup.locator("#address").fill(person.origin)
  const approving = context.waitForEvent("page")
  await popup.locator("[type=submit]").click()
  const approve = await approving
  // As the browser does once the person clicks into that tab.
  await popup.close()
  await approve.getByRole("button", { name: "Connect", exact: true }).click()
  await approve.waitForEvent("close", { timeout: 30_000 })
}
