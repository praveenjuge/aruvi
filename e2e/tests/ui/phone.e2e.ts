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

  test("the installed app is in the share sheet, and saves what's shared", web, async ({ app, screen, browser, me }) => {
    const manifest = await (await me.fetch("/manifest.webmanifest")).json()
    expect(manifest.share_target).toMatchObject({ action: "/share", method: "GET" })
    for (const icon of manifest.icons) expect((await me.fetch(icon.src)).ok).toBe(true)

    // Apps often share a link inside the text, rather than as the URL.
    await app.open(`/share?title=Recipe&text=${encodeURIComponent("Try this http://127.0.0.1:9/dosa.")}`)
    await expect(browser).toHaveURL(/\/items\//)
    await expect(screen.getByRole("heading", { level: 1 })).toHaveText("http://127.0.0.1:9/dosa")
    await expect(browser.locator(".toast").filter({ hasText: "Saved" })).toBeVisible()

    await app.open(`/share?title=${encodeURIComponent("Shopping")}&text=${encodeURIComponent("Cardamom and jaggery")}`)
    await expect(screen.getByRole("heading", { level: 1 })).toHaveText("Shopping")
    await expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue("Cardamom and jaggery")

    await app.open("/share")
    await expect(screen.getByText("There was nothing to save.")).toBeVisible()
  })
})
