import { describe, expect, signedIn, web } from "../../support/test.ts"

describe("opening the app", () => {
  signedIn("takes one request for everything on screen, shows what was there last time at once, and then what changed", web, async ({ app, browser, screen, me }) => {
    const note = (text: string, tags: ReadonlyArray<string>) => me.json("/api/v1/items/notes", { method: "POST", body: { note: text, title: text, tags } })
    const asked = () => browser.evaluate(() => performance.getEntriesByType("resource").map(({ name }) => new URL(name).pathname).filter((path) => path.startsWith("/api/")))
    const heading = (name: string) => screen.getByRole("heading", { name })
    await note("Filter coffee", ["kitchen"])

    await app.open("/")
    await expect(heading("Filter coffee")).toBeVisible()
    for (const path of ["/api/v1/session", "/api/v1/me/open"]) expect((await asked()).filter((url) => url === path)).toHaveLength(1)
    for (const path of ["/api/v1/me/settings", "/api/v1/folders", "/api/v1/tags", "/api/v1/items"]) expect(await asked()).not.toContain(path)
    await browser.evaluate(() => navigator.serviceWorker.ready.then(() => true))
    await expect.poll(() => browser.evaluate(() => caches.open("aruvi-api-1").then((cache) => cache.keys()).then((keys) => keys.length))).toBeGreaterThanOrEqual(5)

    await note("Banana chips", ["snacks"])
    let answer = () => {}
    const held = new Promise<void>((resolve) => answer = resolve)
    await browser.route("**/api/v1/me/open?**", async (route) => {
      await held
      await route.continue()
    })
    await app.open("/")
    await expect(heading("Filter coffee")).toBeVisible()
    await expect(heading("Banana chips")).toHaveCount(0)
    answer()
    await expect(heading("Banana chips")).toBeVisible()
    await expect(heading("Filter coffee")).toBeVisible()
  })

  signedIn("shows nothing from last time once someone is signed out", web, async ({ app, browser, screen, me }) => {
    await me.json("/api/v1/items/notes", { method: "POST", body: { note: "Private", title: "Private" } })
    await app.open("/")
    await expect(screen.getByRole("heading", { name: "Private" })).toBeVisible()
    await browser.evaluate(() => navigator.serviceWorker.ready.then(() => true))
    await screen.getByRole("link", { name: "Settings" }).click()
    await screen.getByRole("button", { name: "Sign out" }).click()
    await expect(browser).toHaveURL(/\/login$/)
    await app.open("/")
    await expect(screen.getByRole("heading", { name: "Sign in to Aruvi" })).toBeVisible()
    const kept = await browser.evaluate(() => caches.open("aruvi-api-1").then((cache) => cache.keys()).then((keys) => keys.map(({ url }) => new URL(url).pathname)))
    expect(kept.filter((path) => path !== "/api/v1/session")).toEqual([])
    expect(await browser.evaluate(() => localStorage.getItem("aruvi-opened"))).toBeNull()
  })
})
