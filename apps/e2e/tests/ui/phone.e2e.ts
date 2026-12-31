import { signedInPages } from "../../support/pages.ts"
import { describe, expect, signedIn, test, web } from "../../support/test.ts"

describe("on a phone", () => {
  signedIn("the library works on a small screen", web, async ({ app, screen, browser }) => {
    await browser.setViewport({ width: 390, height: 844 })
    await app.open("/")
    const sidebar = browser.locator(".sidebar")
    await expect(sidebar).not.toBeInViewport()
    await screen.getByRole("button", { name: "Menu" }).click()
    await expect(sidebar).toBeInViewport()
    await screen.getByRole("link", { name: "Archive" }).click()
    await expect(browser).toHaveURL(/\/archive$/)
    await expect(sidebar).not.toBeInViewport()
    expect(await browser.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false)
  })

  test("every page fits, with controls that don't cover each other and fields a phone won't zoom in on", web, async ({ app, screen, browser, admin }) => {
    await browser.setCookies(admin.cookies.map((cookie) => ({ ...cookie, url: admin.origin })))
    const word = "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch".repeat(2)
    const { body: { folder } } = await admin.json("/api/v1/folders", { method: "POST", body: { name: word } })
    const { body: { item } } = await admin.json("/api/v1/items/notes", { method: "POST", body: { title: word, note: `${word}\n\n| ${`${word} | `.repeat(4)}\n|${"---|".repeat(4)}\n| ${"a | ".repeat(4)}`, tags: [word.slice(0, 50)], folder: folder.id } })
    for (const width of [320, 390]) {
      await browser.setViewport({ width, height: 844 })
      for (const path of signedInPages({ item: item.id, folder: folder.id })) {
        await app.open(path)
        await expect(screen.getByRole("heading", { level: 1 })).toHaveCount(1)
        await expect(browser.locator("[aria-busy=true]")).toHaveCount(0)
        const problems = await browser.evaluate(() => {
          const name = (element: Element) => element.getAttribute("aria-label") || element.id || element.textContent
          const page = document.documentElement
          const shown = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter((element) => element.checkVisibility({ visibilityProperty: true }))
          const controls = shown(":is(.app-bar, .mobile-bar, .settings-page) :is(a, button, input)")
          const covered = controls.flatMap((one, n) => controls.slice(n + 1).filter((other) => {
            const [a, b] = [one.getBoundingClientRect(), other.getBoundingClientRect()]
            return a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1
          }).map((other) => `${name(one)} and ${name(other)} overlap`))
          return [
            ...page.scrollWidth > innerWidth ? [`${page.scrollWidth}px wide`] : [],
            ...controls.filter((one) => one.getBoundingClientRect().right > innerWidth).map((one) => `${name(one)} is cut off`),
            ...covered,
            ...shown("input:not([type=checkbox], [type=radio], [type=file]), textarea").filter((field) => parseFloat(getComputedStyle(field).fontSize) < 16).map((field) => `${name(field)} zooms in`),
            ...shown(".empty-state > .row-actions").filter((row) => {
              const [box, buttons] = [row.getBoundingClientRect(), [...row.children].map((button) => button.getBoundingClientRect())]
              return Math.abs(Math.min(...buttons.map(({ left }) => left)) - box.left - (box.right - Math.max(...buttons.map(({ right }) => right)))) > 2
            }).map((row) => `${name(row)} isn't in the middle`),
            ...shown(".sidebar a, .sidebar button").length > 0 ? ["the closed menu can be reached with a keyboard"] : []
          ]
        })
        expect(problems, `${path} at ${width}px`).toEqual([])
      }
    }
  })

  test("an article with a wide table keeps to its column on every screen", web, async ({ app, browser, me }) => {
    const cells = Array.from({ length: 14 }, (_, n) => `<td>Gauging_station_${n}</td>`).join("")
    const text = "The river rises in the hills and runs east to the sea, past dams, temples and paddy fields. ".repeat(8)
    const html = `<html><head><title>Kaveri</title></head><body><article><h1>Kaveri</h1><p>${text}</p><table><tr>${cells}</tr><tr>${cells}</tr></table><p>${text}</p></article></body></html>`
    const { item } = await (await me.fetch("/api/v1/items/links", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "http://127.0.0.1:9/kaveri", html })
    })).json()
    await app.open(`/items/${item.id}`)
    await expect(browser.locator(".prose table")).toBeVisible()
    for (const width of [1440, 1024, 390]) {
      await browser.setViewport({ width, height: 844 })
      const { over, scrolls } = await browser.evaluate(() => {
        const column = document.querySelector(".item-main")!
        const edge = column.getBoundingClientRect().right + 1
        const table = document.querySelector(".prose table")!
        return {
          over: [...column.children].filter((child) => child.getBoundingClientRect().right > edge).map((child) => child.className),
          scrolls: table.getBoundingClientRect().right <= edge && table.scrollWidth > table.clientWidth
        }
      })
      expect({ width, over, scrolls }).toEqual({ width, over: [], scrolls: true })
    }
  })

  test("the installed app is in the share sheet, and saves what's shared", web, async ({ app, screen, browser, me }) => {
    const manifest = await (await me.fetch("/manifest.webmanifest")).json()
    expect(manifest.share_target).toMatchObject({ action: "/share", method: "GET" })
    for (const icon of manifest.icons) expect((await me.fetch(icon.src)).ok).toBe(true)

    await app.open(`/share?title=Recipe&text=${encodeURIComponent("Try this http://127.0.0.1:9/dosa.")}`)
    await expect(browser).toHaveURL(/\/items\//)
    await expect(screen.getByRole("heading", { level: 1 })).toHaveText("http://127.0.0.1:9/dosa")
    await expect(browser.locator(".toast").filter({ hasText: "Saved" })).toBeVisible()

    await app.open(`/share?title=${encodeURIComponent("Shopping")}&text=${encodeURIComponent("Cardamom and jaggery")}`)
    await expect(screen.getByRole("heading", { level: 1 })).toHaveText("Shopping")
    await expect(browser.locator(".note-page")).toContainText("Cardamom and jaggery")

    await app.open("/share")
    await expect(screen.getByText("There was nothing to save.")).toBeVisible()
  })
})
