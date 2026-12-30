import { createReadStream, existsSync, readdirSync, statSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { extname, join } from "node:path"
import { type BrowserContext, chromium, expect, type Page } from "@playwright/test"
import { type ImageName, images, type PageName, pageFile, pages, pictureFile } from "../sample/pages.ts"
import { strings } from "../src/strings.ts"
import { demo } from "./vite.ts"

/**
 * Tries the built demo in a real browser: every page opens, changes work and
 * go away on a reload, and nothing is asked of a server but the demo's own files.
 * `AT=https://…` checks a published one instead.
 */
const dist = join(demo, "dist")
const kinds: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".webp": "image/webp", ".svg": "image/svg+xml", ".md": "text/plain; charset=utf-8" }

/** Answers the way the published site does, with the page for any address under `/demo`. */
const server = createServer((request, response) => {
  const { pathname } = new URL(request.url!, "http://demo")
  const file = /^\/demo(?:\/|$)/.test(pathname) ? join(dist, "demo.html") : join(dist, pathname.replace(/^\/api\/v1\/files\/(.*)$/, "/demo-files/saved/$1.webp"))
  if (!file.startsWith(dist) || !existsSync(file) || !statSync(file).isFile()) return void response.writeHead(404).end()
  response.writeHead(200, { "content-type": kinds[extname(file)] ?? "application/octet-stream" })
  createReadStream(file).pipe(response)
})
await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready))
const at = process.env.AT ?? `http://127.0.0.1:${(server.address() as AddressInfo).port}`

const wrong: Array<string> = []

for (const [name, page] of Object.entries(pages)) {
  if (page.licence === "" || !page.licenceUrl.startsWith("https://")) wrong.push(`${name}: has no licence`)
  for (const file of [pageFile(name as PageName), ..."picture" in page ? [pictureFile(name as PageName)] : []]) {
    if (!existsSync(join(dist, file))) wrong.push(`${name}: ${file} is missing`)
  }
}
for (const name of Object.keys(images) as Array<ImageName>) {
  if (!existsSync(join(dist, pictureFile(name)))) wrong.push(`${name}: its picture is missing`)
}
const code = readdirSync(join(dist, "demo-files")).filter((file) => /\.(?:js|wasm)$/.test(file)).reduce((size, file) => size + statSync(join(dist, "demo-files", file)).size, 0)
if (code > 3_500_000) wrong.push(`The demo's code is ${code} bytes. Look at what grew: a part of the server may have slipped in.`)

const allowed = /^\/(?:demo(?:\/|$)|demo-files\/|api\/v1\/files\/)/

/** What Cloudflare adds to a published page on its own. The page's policy keeps its analytics from running. */
const fromCloudflare = /static\.cloudflareinsights\.com|\/cdn-cgi\//

const open = async (context: BrowserContext, path: string) => {
  const page = await context.newPage()
  page.setDefaultTimeout(10_000)
  page.on("pageerror", (error) => wrong.push(`${path}: ${error.message}`))
  page.on("console", (message) => {
    if (message.type() === "error" && !fromCloudflare.test(message.text())) wrong.push(`${path}: ${message.text()}`)
  })
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (/^(?:data|blob):$/.test(url.protocol) || fromCloudflare.test(url.href)) return
    if (url.origin !== at || !allowed.test(url.pathname)) wrong.push(`${path}: asked for ${request.url()}`)
  })
  await page.goto(at + path)
  await expect(page.locator("main")).toBeVisible()
  await expect(page.getByRole("link", { name: strings.install })).toBeVisible()
  return page
}

const screens = [
  ["", "Everything"],
  ["/pinned", "Pinned"],
  ["/later", "Read later"],
  ["/archive", "Archive"],
  ["/trash", "Trash"],
  ["/add", "Add"],
  ["/settings/account", "Account"],
  ["/settings/connections", "Connections"],
  ["/settings/automation", "Automation"],
  ["/settings/tags", "Tags & folders"],
  ["/settings/data", "Data"],
  ["/settings/activity", "Activity"],
  ["/settings/people", "People"],
  ["/settings/system", "System"]
] as const

const everyScreen = async (context: BrowserContext) => {
  for (const [path, heading] of screens) {
    const page = await open(context, `/demo${path}`)
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeAttached()
    await expect(page.getByRole("alert")).toHaveCount(0)
    // Pictures load as they come into view, so go past them all.
    for (const picture of await page.locator("main img").all()) {
      await picture.scrollIntoViewIfNeeded()
      await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth), { message: `a picture on ${path}` }).toBeGreaterThan(0)
    }
    await page.waitForLoadState("networkidle")
    await page.close()
  }
}

const titles = (page: Page) => page.locator(".item h3")
const toast = (page: Page, text: string | RegExp) => page.locator(".toast").filter({ hasText: text })

const aVisit = async (context: BrowserContext) => {
  const page = await open(context, "/demo")
  await expect(titles(page)).toContainText(["Welcome", pages.webb.title])

  await page.getByRole("button", { name: "Add", exact: true }).click()
  await page.getByRole("button", { name: pages.kyoto.title }).click()
  await page.getByRole("button", { name: "Save", exact: true }).click()
  const saved = page.getByRole("region", { name: "Just saved" })
  await expect(saved.getByRole("heading", { level: 3 })).toHaveText([pages.kyoto.title])
  await page.getByLabel("Link or note").fill("https://example.net/some/page")
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await expect(saved.getByRole("heading", { level: 3 }).first()).toHaveText("example.net/some/page")

  await page.getByRole("link", { name: "Everything" }).first().click()
  const search = page.getByLabel("Search your library")
  await search.fill("kyoto")
  await expect(titles(page).first()).toHaveText(pages.kyoto.title)
  await titles(page).first().click()
  await expect(page.getByRole("heading", { level: 1, name: pages.kyoto.title })).toBeVisible()
  await expect(page.locator(".prose")).toContainText("temples")

  await page.getByRole("button", { name: "Add a tag" }).click()
  await page.getByRole("combobox", { name: "Add a tag" }).fill("someday")
  await page.keyboard.press("Enter")
  await expect(page.locator(".tag-person").filter({ hasText: "someday" })).toBeVisible()
  await page.locator("main").click({ position: { x: 5, y: 200 } })
  await page.keyboard.press("#")
  await expect(toast(page, /trash/i)).toBeVisible()
  await toast(page, /trash/i).getByRole("button", { name: "Undo" }).click()

  await page.getByRole("link", { name: "Everything" }).first().click()
  await page.getByLabel("Search your library").fill("tag:someday")
  await expect(titles(page)).toHaveText([pages.kyoto.title])
  await page.reload()
  await expect(page.getByText("No matches")).toBeVisible()
  await page.close()
}

const browser = await chromium.launch(process.env.CHROMIUM_PATH === undefined ? {} : { executablePath: process.env.CHROMIUM_PATH })
try {
  const visits = await Promise.allSettled([
    browser.newContext().then(everyScreen),
    browser.newContext().then(aVisit)
  ])
  for (const visit of visits) if (visit.status === "rejected") wrong.push(String(visit.reason))
} finally {
  await browser.close()
  server.close()
}
if (wrong.length > 0) {
  console.error(`demo: ${wrong.length} problems\n\n${wrong.join("\n\n")}`)
  process.exit(1)
}
console.log("demo: every page opens, changes work, and nothing leaves the browser")
