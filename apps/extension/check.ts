import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type BrowserContext, chromium, expect, type Page } from "@playwright/test"
import { bundleWorker, setup } from "../../tooling/scripts/local.ts"
import { admin, bundleDir, eventually, type Person, root, startAruvi } from "../e2e/support/aruvi.ts"
import { strings as t } from "./src/strings.ts"

/**
 * Tries the built extension in a real Chromium against a real Aruvi: signs
 * in, saves the page, files and tags it, and undoes it. Build it first.
 * `SHOTS=folder` keeps a picture of each step.
 */
const article = "Rivers of the Western Ghats"
const site = createServer((_, response) => {
  response.setHeader("content-type", "text/html")
  response.end(`<title>${article}</title><h1>${article}</h1><p id="members"></p><script>members.textContent = "Only signed-in readers see this."</script>`)
})
await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve))
// The page is on `localhost` and Aruvi on `127.0.0.1`, so access to one isn't access to the other.
const page = `http://localhost:${(site.address() as AddressInfo).port}/rivers`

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

const wrong: Array<string> = []
const step = async (name: string, popup?: Page) => {
  console.log(`✓ ${name}`)
  if (popup !== undefined && process.env.SHOTS !== undefined) await popup.screenshot({ path: join(process.env.SHOTS, `${name}.png`) })
}

const background = async (context: BrowserContext) => context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker")

interface TestChrome {
  readonly tabs: { query(query: object): Promise<Array<object>> }
  readonly contextMenus: { readonly onClicked: { dispatch(click: object, tab: object): void } }
  readonly bookmarks: { create(bookmark: object): Promise<unknown> }
}

/**
 * Playwright can't reach the real popup, so this opens its page in a tab,
 * with the tab it would have been opened on as the active one.
 */
const openPopup = async (context: BrowserContext) => {
  const worker = await background(context)
  const popup = await context.newPage()
  popup.setDefaultTimeout(10_000)
  await popup.setViewportSize({ width: 352, height: 560 })
  await popup.addInitScript((url) => {
    const { tabs } = (globalThis as unknown as { chrome: { tabs: { query: TestChrome["tabs"]["query"] } } }).chrome
    const query = tabs.query.bind(tabs)
    tabs.query = () => query({ url })
  }, page)
  popup.on("pageerror", (error) => wrong.push(error.message))
  popup.on("console", (message) => message.type() === "error" && wrong.push(message.text()))
  await popup.goto(worker.url().replace("background.js", "popup.html"))
  return popup
}

const items = async (person: Person) => (await person.json("/api/v1/items")).body.items as Array<{ id: string; title: string; note: string; folderId: string | null; tags: Array<{ name: string }> }>

const context = await chromium.launchPersistentContext(join(temporary, "profile"), {
  channel: "chromium",
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`]
})
try {
  const person = await admin(aruvi.origin)
  const { body: { folder } } = await person.json("/api/v1/folders", { method: "POST", body: { name: "work/rivers" } })
  await context.addCookies(person.cookies.map((cookie) => ({ ...cookie, url: aruvi.origin })))
  const tab = await context.newPage()
  await tab.goto(page)

  let popup = await openPopup(context)
  await popup.getByLabel(t.connect.address).fill("http://aruvi.example.com")
  await popup.getByRole("button", { name: t.connect.button }).click()
  await expect(popup.getByRole("alert")).toHaveText(t.errors.badAddress)
  await step("refuses an address without encryption", popup)

  await popup.getByLabel(t.connect.address).fill(aruvi.origin)
  const approving = context.waitForEvent("page")
  await popup.getByRole("button", { name: t.connect.button }).click()
  const approve = await approving
  // As the browser does once the person clicks into that tab.
  await popup.close()
  await approve.getByRole("button", { name: "Connect", exact: true }).click()
  const [saved] = await eventually(async () => {
    const found = await items(person)
    return found.length > 0 ? found : undefined
  }, 30_000)
  expect(saved).toMatchObject({ title: article })
  await expect.poll(() => approve.isClosed()).toBe(true)
  await step("signs in, closes the tab and saves the page")

  popup = await openPopup(context)
  await expect(popup.getByRole("heading")).toHaveText(t.saved.savedAgain)
  await popup.getByLabel(t.saved.folder).selectOption({ label: "work / rivers" })
  await expect.poll(async () => (await items(person))[0]!.folderId).toBe(folder.id)
  await popup.getByLabel(t.saved.tags).fill("Rivers, kaveri")
  await popup.getByLabel(t.saved.tags).press("Enter")
  await expect(popup.getByRole("listitem")).toHaveText(["kaveri", "rivers"])
  await popup.getByRole("button", { name: t.saved.removeTag("kaveri") }).click()
  await expect(popup.getByRole("listitem")).toHaveText(["rivers"])
  await popup.getByLabel(t.saved.note, { exact: true }).fill("For the trip")
  await popup.getByRole("button", { name: t.saved.saveNote }).click()
  await expect(popup.getByRole("status")).toHaveText(t.saved.noteSaved)
  expect(await items(person)).toMatchObject([{ note: "For the trip", tags: [{ name: "rivers" }] }])
  await step("files, tags and notes what it saved", popup)

  const content = await eventually(async () => {
    const { body } = await person.json(`/api/v1/items/${saved!.id}`)
    return body.content?.includes("Only signed-in readers") ? body.content as string : undefined
  })
  expect(content).toContain("Only signed-in readers see this.")
  await step("sends the page as the browser shows it")

  await popup.getByRole("button", { name: t.saved.undo }).click()
  await expect(popup.getByRole("heading")).toHaveText(t.saved.undoneAgain)
  await step("undoes a save", popup)

  const worker = await background(context)
  await worker.evaluate(async (url) => {
    const { chrome } = globalThis as unknown as { chrome: TestChrome }
    const [tab] = await chrome.tabs.query({ url })
    chrome.contextMenus.onClicked.dispatch({ menuItemId: "selection", selectionText: "Two\nlines", pageUrl: url }, tab!)
    await chrome.bookmarks.create({ title: "Fish & chips", url: "https://example.com/?a=1&b=2" })
  }, page)
  const note = await eventually(async () => (await items(person)).find((item) => item.note.startsWith(">")))
  expect(note).toMatchObject({ title: article, note: `> Two\n> lines\n\n[${article}](${page})` })
  await step("saves selected text as a note")

  await popup.getByRole("button", { name: t.imports.button }).click()
  await expect(popup.getByRole("heading")).toHaveText(t.imports.title)
  expect((await items(person)).map(({ title }) => title)).toContain("Fish & chips")
  await step("imports bookmarks", popup)
  await popup.getByRole("button", { name: t.saved.undo }).click()
  await expect(popup.getByRole("heading")).toHaveText(t.imports.undone)

  await popup.getByRole("button", { name: t.account.disconnect }).click()
  await expect(popup.getByLabel(t.connect.address)).toHaveValue(aruvi.origin)
  await step("disconnects", popup)

  expect(wrong).toEqual([])
} catch (error) {
  console.error(wrong.join("\n"))
  throw error
} finally {
  await context.close()
  await aruvi.stop()
  site.close()
  rmSync(temporary, { recursive: true, force: true })
}
