import type { Browser } from "@e2e-dev/web"
import { describe, expect, signedIn, test, web } from "../../support/test.ts"

const words = "The river rises in the hills and runs east to the sea, past dams, temples and paddy fields. ".repeat(4)

type Saved = { item: { id: string } }

/** What reaches past the right edge of the window. */
const cutOff = (browser: Browser) =>
  browser.evaluate(() =>
    [...document.querySelectorAll("#main *, .sheet *")]
      .filter((element) => {
        const box = element.getBoundingClientRect()
        return box.width > 0 && box.right > window.innerWidth + 1
      })
      .map((element) => element.className || element.tagName)
  )

describe("the page for one item", () => {
  signedIn("the details start open, and stay closed once they're closed", web, async ({ app, screen, browser, me }) => {
    const ids: Array<string> = []
    for (const note of ["First", "Second"]) {
      ids.push((await me.json<Saved>("/api/v1/items/notes", { method: "POST", body: { note } })).body.item.id)
    }
    const details = screen.getByRole("complementary", { name: "Details" })
    await app.open(`/items/${ids[0]}`)
    await expect(details).toBeVisible()

    const hide = screen.getByRole("button", { name: "Hide details" })
    await hide.click()
    await expect(details).toHaveCount(0)
    // The button stays under the same finger, and keeps the keyboard's place.
    await expect(screen.getByRole("button", { name: "Show details" })).toBeFocused()

    await app.open(`/items/${ids[1]}`)
    await expect(screen.getByRole("heading", { level: 1 })).toHaveText("Second")
    await expect(details).toHaveCount(0)

    await browser.keyboard.press("i")
    await expect(details).toBeVisible()
    await browser.reload()
    await expect(details).toBeVisible()
  })

  signedIn("writing a note brings the details out, and they go away again after", web, async ({ app, screen, browser, me }) => {
    const { body: { item } } = await me.json<Saved>("/api/v1/items/links", {
      method: "POST",
      body: { url: "http://127.0.0.1:9/kaveri", html: `<html><head><title>Kaveri</title></head><body><article><h1>Kaveri</h1><p>${words}</p></article></body></html>` }
    })
    const details = screen.getByRole("complementary", { name: "Details" })
    await app.open(`/items/${item.id}`)
    // The buttons show before the item does, and E has nothing to edit until then.
    await expect(screen.getByRole("heading", { level: 1 })).toHaveText("Kaveri")
    await screen.getByRole("button", { name: "Hide details" }).click()
    await expect(details).toHaveCount(0)

    await browser.keyboard.press("e")
    const editor = browser.locator("#note-editor")
    await expect(editor).toBeFocused()
    await editor.fill("Ask about the dams")
    await editor.press("ControlOrMeta+Enter")
    await expect(details).toHaveCount(0)
    await expect.poll(async () => (await me.json<{ note: string }>(`/api/v1/items/${item.id}`)).body.note).toBe("Ask about the dams")
    // A dot says there's something of yours in there.
    await expect(browser.locator(".details-dot")).toBeVisible()
  })

  test("back and next follow the list an item was opened from", web, async ({ app, screen, browser, me }) => {
    for (const title of ["Alpha", "Beta", "Gamma"]) {
      const { body: { item } } = await me.json<Saved>("/api/v1/items/links", {
        method: "POST",
        body: { url: `http://127.0.0.1:9/${title}`, html: `<html><head><title>${title}</title></head><body><article><h1>${title}</h1><p>${words}</p></article></body></html>` }
      })
      if (title !== "Beta") await me.json(`/api/v1/items/${item.id}`, { method: "PATCH", body: { readLater: true } })
    }
    await app.open("/later")
    await expect(browser.locator(".item h3")).toHaveCount(2)
    await screen.getByRole("link", { name: "Gamma" }).click()
    await expect(screen.getByRole("heading", { level: 1 })).toHaveText("Gamma")

    // Beta isn't in the list, so the next one is Alpha.
    await browser.locator(".item-end").getByRole("link", { name: /Alpha/ }).click()
    await expect(screen.getByRole("heading", { level: 1 })).toHaveText("Alpha")
    await browser.locator(".app-bar-back").click()
    await expect(browser).toHaveURL(/\/later$/)
  })

  test("a press counts while the rest of the item is still loading", web, async ({ app, screen, browser, me }) => {
    const { body: { item } } = await me.json<Saved>("/api/v1/items/notes", { method: "POST", body: { note: "Kaveri" } })
    await app.open("/")
    await browser.route({ method: "GET", url: `**/api/v1/items/${item.id}` }, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await route.continue()
    })
    await screen.getByRole("link", { name: "Kaveri" }).click()
    await expect(browser.locator(".item-screen")).toHaveAttribute("aria-busy", "true")
    await screen.getByRole("toolbar", { name: "Item actions" }).getByRole("button", { name: "Pin", exact: true }).click()
    await expect(screen.getByRole("toolbar", { name: "Item actions" }).getByRole("button", { name: "Unpin" })).toBeVisible()
  })

  signedIn("a note that starts with its title shows it once", web, async ({ app, screen, browser, me }) => {
    const { body: { item } } = await me.json<Saved>("/api/v1/items/notes", { method: "POST", body: { note: "# Dosa batter\n\nSoak the rice.\n\n## Later\n\nGrind it." } })
    await app.open(`/items/${item.id}`)
    await expect(browser.locator(".note-page")).toContainText("Soak the rice.")
    await expect(screen.getByRole("heading", { name: "Dosa batter" })).toHaveCount(1)
    await expect(screen.getByRole("heading", { name: "Later" })).toBeVisible()
  })

  test("a tag is added from the ones in the library, and a folder is made while filing", web, async ({ app, screen, browser, me }) => {
    await me.json("/api/v1/items/notes", { method: "POST", body: { note: "Other", tags: ["rivers"] } })
    const { body: { item } } = await me.json<Saved>("/api/v1/items/notes", { method: "POST", body: { note: "Kaveri" } })
    await app.open(`/items/${item.id}`)

    await screen.getByRole("button", { name: "Add a tag" }).click()
    await screen.getByRole("combobox", { name: "Add a tag" }).fill("riv")
    await screen.getByRole("option", { name: /^rivers/ }).click()
    await expect(browser.locator(".tag-person").filter({ hasText: "rivers" })).toBeVisible()

    await screen.getByRole("combobox", { name: "Folder" }).click()
    await browser.keyboard.type("Trips")
    await screen.getByRole("option", { name: "Make “Trips”" }).click()
    await expect(screen.getByRole("combobox", { name: "Folder" })).toContainText("Trips")
    await expect.poll(async () => (await me.json<{ folderPath: string | null }>(`/api/v1/items/${item.id}`)).body.folderPath).toBe("Trips")
  })

  test("everything fits a phone, with the details in a sheet", web, async ({ app, screen, browser, me }) => {
    // There's no such page, so it can't be read.
    const { body: { item } } = await me.json<Saved>("/api/v1/items/links", { method: "POST", body: { url: `${app.baseUrl}/api/v1/nothing-here` } })
    await browser.setViewport({ width: 390, height: 844 })
    await app.open(`/items/${item.id}`)
    await expect(screen.getByRole("button", { name: "Try again" })).toBeVisible()
    expect(await cutOff(browser)).toEqual([])

    const sheet = screen.getByRole("dialog", { name: "Details" })
    await expect(sheet).toHaveCount(0)
    await screen.getByRole("button", { name: "Show details" }).click()
    await expect(sheet).toBeVisible()
    await expect.poll(() => cutOff(browser)).toEqual([])
    await sheet.getByRole("button", { name: "More" }).click()
    await screen.getByRole("menuitem", { name: "Rename" }).click()
    // The sheet makes way for the title's field.
    await expect(sheet).toHaveCount(0)
    await expect(browser.locator("#item-title")).toBeFocused()
  })
})
