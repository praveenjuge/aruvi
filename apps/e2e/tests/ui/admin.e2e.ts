import { adminEmail, password, signUp, uniqueEmail } from "../../support/aruvi.ts"
import { emailedLink } from "../../../../tooling/scripts/local.ts"
import { asNewVisitor, describe, expect, inBrowser, signedIn, test, web } from "../../support/test.ts"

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

  test("the admin sees what the Cloudflare account has left", web, async ({ app, screen, browser, fresh }) => {
    const admin = await signUp(fresh.origin, adminEmail)
    await inBrowser(browser, admin)
    await app.open(`${fresh.origin}/settings/admin`)
    const hosting = screen.getByRole("region", { name: "Cloudflare", exact: true })
    await expect(hosting.getByRole("row", { name: /Changes written today/ })).toContainText("of 100,000")
    await hosting.getByRole("switch", { name: "This account is on Workers Paid" }).click()
    await expect(hosting.getByRole("row", { name: /Changes written today/ })).not.toContainText("of")
  })

  test("the admin turns on registration and sets limits, and a newcomer creates an account", web, async ({ app, screen, browser, fresh }) => {
    await inBrowser(browser, await signUp(fresh.origin, adminEmail))
    await app.open(`${fresh.origin}/settings/admin`)
    const limits = screen.getByRole("region", { name: "Registration and limits" })
    const choose = async (setting: string, option: string) => {
      const box = limits.getByRole("combobox", { name: setting })
      await box.click()
      await screen.getByRole("option", { name: option, exact: true }).click()
      await expect(box).toContainText(option)
    }
    const registration = limits.getByRole("switch", { name: "Public registration" })
    await expect(registration).not.toBeChecked()
    await choose("Room for files, each person", "500 MB")
    await registration.click()
    await expect(registration).toBeChecked()
    await choose("Accounts at most", "10")

    await screen.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "General" }).click()
    await screen.getByRole("button", { name: "Sign out" }).click()
    await asNewVisitor(browser)
    await screen.getByRole("link", { name: "Create an account" }).click()
    const newcomer = uniqueEmail("newcomer")
    await screen.getByLabel("Email").fill(newcomer)
    await screen.getByRole("button", { name: "Email me a link" }).click()
    await app.open(await emailedLink(fresh.origin, newcomer))
    await screen.getByLabel("Password").fill(password)
    await screen.getByRole("button", { name: "Save password" }).click()
    await expect(screen.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()
    await app.open(`${fresh.origin}/settings/data`)
    await expect(screen.getByText(/of the 500 MB you have for them/)).toBeVisible()
    await expect(screen.getByRole("link", { name: "Admin" })).toHaveCount(0)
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
