import { adminEmail, signUp, uniqueEmail } from "../../support/aruvi.ts"
import { describe, expect, inBrowser, signedIn, test, web } from "../../support/test.ts"

describe("admin", () => {
  test("the admin turns on automatic updates from a page on GitHub with the file filled in", web, async ({ app, screen, browser, fresh }) => {
    await inBrowser(browser, await signUp(fresh.origin, adminEmail))
    await app.open(`${fresh.origin}/settings/admin`)
    const updates = screen.getByRole("region", { name: "Updates" })
    await expect(updates.getByText(/^This is Aruvi /)).toBeVisible()
    await expect(updates.getByRole("link", { name: "Turn on" })).toBeVisible()
    const page = new URL((await updates.getByRole("link", { name: "Turn on" }).getAttribute("href"))!)
    expect(page.origin + page.pathname).toBe("https://github.com/someone/my-links/new/main")
    expect(page.searchParams.get("filename")).toBe(".github/workflows/update.yml")
    expect(page.searchParams.get("value")).toContain("node tooling/scripts/update.ts")
  })

  test("AI is on from the start, and the admin can switch it off", web, async ({ app, screen, browser, fresh }) => {
    const admin = await signUp(fresh.origin, adminEmail)
    await inBrowser(browser, admin)
    await app.open(`${fresh.origin}/settings/admin`)
    const ai = screen.getByRole("region", { name: "AI", exact: true })
    const use = ai.getByRole("switch", { name: "Use Cloudflare's AI" })
    await expect(use).toBeChecked()
    await expect(ai.getByRole("heading", { name: "Jobs" })).toBeVisible()
    await use.click()
    await expect(use).not.toBeChecked()
    await expect(ai.getByRole("heading", { name: "Jobs" })).toHaveCount(0)
    await app.open(`${fresh.origin}/settings/admin`)
    await expect(use).not.toBeChecked()
  })

  test("the admin sees what the Cloudflare account has left, and goes back in time only once there's a past", web, async ({ app, screen, browser, fresh }) => {
    const admin = await signUp(fresh.origin, adminEmail)
    await inBrowser(browser, admin)
    // Cloudflare keeps the database's history, which its local runtime doesn't, so only the page is tested here.
    let asked: unknown
    const status = (await admin.json("/api/v1/admin/hosting")).body
    await app.open(`${fresh.origin}/settings/admin`)
    const hosting = screen.getByRole("region", { name: "Cloudflare", exact: true })
    await expect(hosting.getByRole("row", { name: /Changes written today/ })).toContainText("of 100,000")
    await expect(hosting.getByText(/nothing to go back to yet/)).toBeVisible()
    await hosting.getByRole("switch", { name: "This account is on Workers Paid" }).click()
    await expect(hosting.getByRole("row", { name: /Changes written today/ })).not.toContainText("of")

    await browser.route(/\/admin\/hosting$/, (route) =>
      route.fulfill({ json: { ...status, restore: { from: Date.now() - 2 * 86_400_000, updates: [], wentBackAt: null } } }))
    await browser.route(/\/hosting\/go-back$/, async (route) => {
      asked = JSON.parse(route.request.postData!)
      await route.fulfill({ status: 204 })
    })
    await app.open(`${fresh.origin}/settings/admin`)
    await hosting.getByRole("combobox").click()
    await expect(screen.getByRole("option", { name: "This time last week" })).toHaveCount(0)
    await screen.getByRole("option", { name: "This time yesterday" }).click()
    await hosting.getByRole("button", { name: "Go back" }).click()
    const confirm = screen.getByRole("alertdialog", { name: "Go back: This time yesterday?" })
    await confirm.getByRole("button", { name: "Go back" }).click()
    await expect(confirm.getByRole("button", { name: "Going back…" })).toBeVisible()
    // The page loads again once Aruvi has.
    await expect(confirm).toHaveCount(0)
    const { to } = asked as { to: number }
    expect(Math.abs(Date.now() - 86_400_000 - to)).toBeLessThan(60_000)
  })

  test("the admin deletes someone's account and their library", web, async ({ app, screen, browser, admin }) => {
    const leaving = await signUp(admin.origin, uniqueEmail("leaving"))
    const name = leaving.email
    await leaving.json("/api/v1/items/notes", { method: "POST", body: { note: "Something of theirs" } })

    await inBrowser(browser, admin)
    await app.open("/settings/admin")
    const accounts = screen.getByRole("region", { name: "Accounts" })
    await expect(accounts.getByRole("row", { name: new RegExp(adminEmail) })).not.toContainText("Delete")
    await accounts.getByRole("button", { name: `Delete ${name}` }).click()
    const confirm = screen.getByRole("alertdialog", { name: `Delete ${name}?` })
    await confirm.getByRole("button", { name: "Cancel" }).click()
    await expect(accounts.getByRole("cell", { name })).toBeVisible()

    await accounts.getByRole("button", { name: `Delete ${name}` }).click()
    await confirm.getByRole("button", { name: "Delete for good" }).click()
    await expect(browser.locator(".toast").filter({ hasText: `Deleted ${name} and their library.` })).toBeVisible()
    await expect(accounts.getByRole("cell", { name })).toHaveCount(0)
    expect((await leaving.fetch("/api/v1/items")).status).toBe(401)
  })

  signedIn("members don't see the admin page", web, async ({ app, screen }) => {
    await app.open("/settings")
    await expect(screen.getByRole("heading", { level: 1, name: "General" })).toBeVisible()
    await expect(screen.getByRole("link", { name: "Admin" })).toHaveCount(0)
    await app.open("/settings/admin")
    await expect(screen.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible()
  })
})
