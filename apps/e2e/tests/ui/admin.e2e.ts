import { aiKey, catSummary } from "../../support/ai.ts"
import { adminEmail, signUp, uniqueEmail } from "../../support/aruvi.ts"
import { cloudflareTest, describe, expect, inBrowser, serverTest, signedIn, test, web } from "../../support/test.ts"

describe("admin", () => {
  serverTest("the admin sets up AI, and new items get summaries, tags and search by meaning", web, async ({ app, screen, browser, services, fresh }) => {
    const admin = await signUp(fresh.origin, adminEmail)
    await inBrowser(browser, admin)
    await app.open(`${fresh.origin}/settings/admin`)
    const ai = screen.getByRole("region", { name: "AI", exact: true })
    await ai.getByRole("button", { name: "Set up AI" }).click()
    await ai.getByRole("combobox", { name: "Provider" }).click()
    await screen.getByRole("option", { name: "OpenAI-compatible" }).click()
    await ai.getByLabel("Server address").first().fill("not an address")
    await ai.getByRole("button", { name: "Check and save" }).click()
    await expect(ai.getByText("Start the address with http:// or https://")).toBeVisible()

    await ai.getByLabel("Server address").first().fill(services.ai.url)
    await ai.getByLabel("Model", { exact: true }).fill("fake-chat")
    await ai.getByLabel("API key", { exact: true }).fill("wrong-key")
    await ai.getByLabel("Server address").nth(1).fill(services.ai.url)
    await ai.getByLabel("Embedding model").fill("fake-embed")
    await ai.getByRole("button", { name: "Check and save" }).click()
    await expect(ai.getByRole("alert")).toContainText("API key")

    await ai.getByLabel("API key", { exact: true }).fill(aiKey)
    await ai.getByRole("button", { name: "Check and save" }).click()
    await expect(ai.getByText("fake-chat")).toBeVisible()
    await expect(ai.getByRole("heading", { name: "Jobs" })).toBeVisible()

    // Everyone on this Aruvi uses its AI, members included.
    const member = await signUp(fresh.origin, uniqueEmail("member"))
    const { body } = await member.json("/api/v1/items/notes", { method: "POST", body: { note: "Feeding schedule for the cat: wet food in the morning, dry food at night." } })
    await browser.clearCookies()
    await inBrowser(browser, member)
    await app.open(`${fresh.origin}/items/${body.item.id}`)
    await expect(screen.getByRole("region", { name: "Summary" })).toContainText(catSummary, { timeout: 15_000 })
    // Tags only AI added can be kept as the person's own.
    await screen.getByRole("button", { name: "Make cats one of your tags" }).click()
    await expect(screen.getByRole("button", { name: "Remove the tag cats" })).toBeVisible()

    await app.open(`${fresh.origin}/`)
    await screen.getByLabel("Search your library").fill("kitten")
    await expect(screen.getByRole("link", { name: /Feeding schedule for the cat/ }).first()).toBeVisible({ timeout: 15_000 })
  })

  cloudflareTest("AI is on from the start, and the admin can switch it off", web, async ({ app, screen, browser, fresh }) => {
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
