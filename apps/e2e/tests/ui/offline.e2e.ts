import { describe, expect, signedIn, web } from "../../support/test.ts"

/** The URLs the service worker has kept for offline reading. */
const keptUrls = () =>
  caches.open("aruvi-api-1").then((cache) => cache.keys()).then((keys) => keys.map((request) => new URL(request.url).pathname))

/** Whether the page the service worker has kept to open offline is the app. */
const keepsTheApp = () => caches.match("/", { cacheName: "aruvi-shell-1" }).then((page) => page?.text()).then((html) => html?.includes("manifest.webmanifest") ?? false)

describe("offline reading", () => {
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
