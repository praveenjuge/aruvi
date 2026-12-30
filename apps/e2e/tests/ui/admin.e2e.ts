import { adminEmail, password, signUp, uniqueEmail } from "../../support/aruvi.ts"
import { emailedLink } from "../../../../tooling/scripts/local.ts"
import { asNewVisitor, describe, expect, inBrowser, signedIn, test, web } from "../../support/test.ts"

describe("admin", () => {
  test("the admin turns on automatic updates from a page on GitHub with the file filled in", web, async ({ app, screen, browser, fresh }) => {
    await inBrowser(browser, await signUp(fresh.origin, adminEmail))
    await app.open(`${fresh.origin}/settings/system`)
    await expect(screen.getByText(/^Aruvi \d/)).toBeVisible()
    await expect(screen.getByRole("link", { name: "Turn on" })).toBeVisible()
    const page = new URL((await screen.getByRole("link", { name: "Turn on" }).getAttribute("href"))!)
    expect(page.origin + page.pathname).toBe("https://github.com/someone/my-links/new/main")
    expect(page.searchParams.get("filename")).toBe(".github/workflows/update.yml")
    expect(page.searchParams.get("value")).toContain("node tooling/scripts/update.ts")
  })

  test("AI is on from the start, and the admin can switch it off", web, async ({ app, screen, browser, fresh }) => {
    const admin = await signUp(fresh.origin, adminEmail)
    await inBrowser(browser, admin)
    await app.open(`${fresh.origin}/settings/system`)
    const ai = screen.getByRole("region", { name: "AI", exact: true })
    const use = ai.getByRole("switch", { name: "Use Cloudflare's AI" })
    await expect(use).toBeChecked()
    await expect(ai.getByRole("switch", { name: "Summaries" })).toBeVisible()
    await use.click()
    await expect(use).not.toBeChecked()
    await expect(ai.getByRole("switch", { name: "Summaries" })).toHaveCount(0)
    await app.open(`${fresh.origin}/settings/system`)
    await expect(use).not.toBeChecked()
  })

  test("the admin sees what the Cloudflare account has left", web, async ({ app, screen, browser, fresh }) => {
    const admin = await signUp(fresh.origin, adminEmail)
    await inBrowser(browser, admin)
    await app.open(`${fresh.origin}/settings/system`)
    const hosting = screen.getByRole("region", { name: "Usage" })
    await expect(hosting.getByText(/ of 100,000$/)).toBeVisible()
    await hosting.getByRole("switch", { name: "This account is on Workers Paid" }).click()
    await expect(hosting.getByText(/ of 100,000$/)).toHaveCount(0)
    await expect(hosting.getByText("Changes today")).toBeVisible()
  })

  test("the admin turns on registration and sets limits, and a newcomer creates an account", web, async ({ app, screen, browser, fresh }) => {
    await inBrowser(browser, await signUp(fresh.origin, adminEmail))
    await app.open(`${fresh.origin}/settings/people`)
    const choose = async (setting: string, option: string) => {
      const box = screen.getByRole("combobox", { name: setting })
      await box.click()
      await screen.getByRole("option", { name: option, exact: true }).click()
      await expect(box).toContainText(option)
    }
    const registration = screen.getByRole("switch", { name: "Public registration" })
    await expect(registration).not.toBeChecked()
    await choose("Files", "500 MB")
    await registration.click()
    await expect(registration).toBeChecked()

    await screen.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Account" }).click()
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
    await expect(screen.getByText(/ of your 500 MB$/)).toBeVisible()
    await expect(screen.getByRole("link", { name: "People" })).toHaveCount(0)
  })

  test("the admin deletes someone's account and their library", web, async ({ app, screen, browser, admin }) => {
    const leaving = await signUp(admin.origin, uniqueEmail("leaving"))
    const name = leaving.email
    await leaving.json("/api/v1/items/notes", { method: "POST", body: { note: "Something of theirs" } })

    await inBrowser(browser, admin)
    await app.open("/settings/people")
    const accounts = screen.getByRole("region", { name: "Accounts" })
    await expect(accounts.getByRole("button", { name: `More for ${adminEmail}` })).toHaveCount(0)
    const openDelete = async () => {
      await accounts.getByRole("button", { name: `More for ${name}` }).click()
      await screen.getByRole("menuitem", { name: "Delete account" }).click()
    }
    await openDelete()
    const confirm = screen.getByRole("alertdialog", { name: `Delete ${name}?` })
    await confirm.getByRole("button", { name: "Cancel" }).click()
    await expect(accounts.getByRole("rowheader", { name })).toBeVisible()

    await openDelete()
    await confirm.getByRole("button", { name: "Delete for good" }).click()
    await expect(browser.locator(".toast").filter({ hasText: `Deleted ${name} and their library.` })).toBeVisible()
    await expect(accounts.getByRole("rowheader", { name })).toHaveCount(0)
    expect((await leaving.fetch("/api/v1/items")).status).toBe(401)
  })

  signedIn("members don't see the admin's pages", web, async ({ app, screen }) => {
    await app.open("/settings")
    await expect(screen.getByRole("heading", { level: 1, name: "Account" })).toBeVisible()
    for (const [name, path] of [["People", "/settings/people"], ["System", "/settings/system"]] as const) {
      await expect(screen.getByRole("link", { name })).toHaveCount(0)
      await app.open(path)
      await expect(screen.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible()
    }
  })
})
