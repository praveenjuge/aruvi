import { describe, expect, signedIn, web } from "../../support/test.ts"

/** The URLs the service worker has kept for offline reading. */
const keptUrls = () =>
  caches.open("aruvi-api-1").then((cache) => cache.keys()).then((keys) => keys.map((request) => new URL(request.url).pathname))

/** Whether the page the service worker has kept to open offline is the app. */
const keepsTheApp = () => caches.match("/", { cacheName: "aruvi-shell-1" }).then((page) => page?.text()).then((html) => html?.includes("manifest.webmanifest") ?? false)

/** What the browser keeps to open the app with. */
const keptAssets = () =>
  caches.open("aruvi-shell-1").then((cache) => cache.keys()).then((keys) => keys.map((request) => new URL(request.url).pathname).filter((path) => path.startsWith("/assets/")))

describe("a new version", () => {
  signedIn("is offered in a tab that's still open, once, and Reload opens it", web, async ({ app, browser, screen }) => {
    const comeBack = () => browser.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
    const toast = browser.locator(".toast").filter({ hasText: "A new version of Aruvi is ready." })
    await app.open("/later")
    await expect(screen.getByRole("heading", { level: 1, name: "Read later" })).toBeVisible()

    // The same version, and someone else's page, say nothing.
    const looked = () => browser.evaluate(() => performance.getEntriesByType("resource").filter(({ name }) => new URL(name).pathname === "/").length)
    await comeBack()
    await expect.poll(looked).toBe(1)
    let answer = "<h1>Sign in to the Wi-Fi</h1>"
    await browser.route(`${app.baseUrl}/`, (route) => route.fulfill({ contentType: "text/html", body: answer }))
    await comeBack()
    await expect.poll(looked).toBe(2)
    await expect(toast).toHaveCount(0)

    answer = `<script type="module" src="/assets/index-newer.js"></script>`
    await comeBack()
    await expect(toast).toBeVisible()
    await toast.getByRole("button", { name: "Dismiss" }).click()
    await expect(toast).toHaveCount(0)
    await comeBack()
    await expect.poll(looked).toBe(4)
    await expect(toast).toHaveCount(0)

    answer = `<script type="module" src="/assets/index-newest.js"></script>`
    await comeBack()
    await browser.evaluate(() => document.documentElement.dataset["before"] = "yes")
    await toast.getByRole("button", { name: "Reload" }).click()
    await expect.poll(() => browser.evaluate(() => document.documentElement.dataset["before"] ?? null)).toBeNull()
    await expect(screen.getByRole("heading", { level: 1, name: "Read later" })).toBeVisible()
  })

  // Its connection outlives an update, and nobody comes back to it.
  signedIn("reaches a tab that's only left open, within minutes", web, async ({ app, browser, screen }) => {
    await browser.clock.install()
    await app.open("/later")
    await expect(screen.getByRole("heading", { level: 1, name: "Read later" })).toBeVisible()
    await browser.route(`${app.baseUrl}/`, (route) => route.fulfill({ contentType: "text/html", body: `<script type="module" src="/assets/index-newer.js"></script>` }))
    await browser.clock.runFor("05:01")
    await expect(browser.locator(".toast").filter({ hasText: "A new version of Aruvi is ready." })).toBeVisible()
  })
})

describe("offline reading", () => {
  signedIn("the app loads in one go, and an update clears out the files of the version before", web, async ({ app, browser, screen }) => {
    const opened = async () => {
      await app.open("/")
      await expect(screen.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()
    }
    await opened()
    await browser.evaluate(() => navigator.serviceWorker.ready.then(() => true))
    // The session comes with the page and is asked for once, and Settings waits until it's opened.
    const asked = await browser.evaluate(() => performance.getEntriesByType("resource").map(({ name }) => new URL(name).pathname))
    expect(asked.filter((path) => path === "/api/v1/session")).toHaveLength(1)
    expect(asked.filter((path) => path.includes("SettingsPage"))).toEqual([])
    await opened()
    await expect.poll(async () => (await browser.evaluate(keptAssets)).filter((path) => path.startsWith("/assets/App-"))).toHaveLength(1)

    await browser.evaluate(async () => {
      const cache = await caches.open("aruvi-shell-1")
      await cache.put("/", new Response(`<script src="/assets/App-older.js"></script>`))
      await cache.put("/assets/App-older.js", new Response("old"))
      return true
    })
    await opened()
    // Only the App of now is left.
    await expect.poll(async () => (await browser.evaluate(keptAssets)).filter((path) => path.startsWith("/assets/App-")).map((path) => path.includes("older"))).toEqual([false])
  })

  signedIn("the service worker keeps Read later and its items, and lets them go at sign-out", web, async ({ app, browser, screen, me }) => {
    const sw = await me.fetch("/sw.js")
    expect(sw.ok).toBe(true)
    expect(sw.headers.get("cache-control")).toBe("no-cache")

    const later = await me.json("/api/v1/items/notes", { method: "POST", body: { note: "Read on the train", title: "Train reading" } })
    await me.json("/api/v1/items/bulk", { method: "POST", body: { ids: [later.body.item.id], readLater: true } })
    await me.json("/api/v1/items/notes", { method: "POST", body: { note: "Not queued" } })

    await app.open("/")
    await expect(screen.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()
    await browser.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready
      registration.active?.postMessage({ type: "keep-read-later" })
      return true
    })
    await expect.poll(() => browser.evaluate(keptUrls), { timeout: 15_000 }).toEqual(
      expect.arrayContaining(["/offline/read-later", `/api/v1/items/${later.body.item.id}`])
    )

    // The kept page opens the app offline, so the server's own pages never take its place.
    await app.open("/")
    await app.open("/api/v1/docs")
    await expect(screen.getByRole("heading", { level: 1, name: "Aruvi API" })).toBeVisible()
    expect(await browser.evaluate(keepsTheApp)).toBe(true)
    await app.open("/")

    await screen.getByRole("link", { name: "Settings" }).click()
    await screen.getByRole("button", { name: "Sign out" }).click()
    await expect(browser).toHaveURL(/\/login$/)
    await expect.poll(() => browser.evaluate(keptUrls)).not.toContain(`/api/v1/items/${later.body.item.id}`)
  })
})
