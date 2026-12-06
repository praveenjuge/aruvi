import { aiKey, catSummary } from "../../support/ai.ts"
import { adminEmail, eventually, signUp, uniqueEmail } from "../../support/aruvi.ts"
import { describe, expect, inBrowser, signedIn, test, web } from "../../support/test.ts"

describe("admin", () => {
  test("the admin sets up AI, and new items get summaries, tags and search by meaning", web, async ({ app, screen, browser, services, fresh }) => {
    const admin = await signUp(fresh.origin, adminEmail, "Admin")
    await inBrowser(browser, admin)
    await app.open(`${fresh.origin}/admin`)
    const ai = screen.getByRole("region", { name: "AI", exact: true })
    await ai.getByRole("button", { name: "Set up AI" }).click()
    await ai.getByLabel("Provider").selectOption("OpenAI-compatible")
    await ai.getByLabel("Server address").first().fill(services.ai.url)
    await ai.getByLabel("Model", { exact: true }).fill("fake-chat")
    await ai.getByLabel("API key", { exact: true }).fill(aiKey)
    await ai.getByLabel("Server address").nth(1).fill(services.ai.url)
    await ai.getByLabel("Embedding model").fill("fake-embed")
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

    // A newer note on another topic mustn't show: search goes by meaning, not by date.
    const { body: { item: tomatoes } } = await member.json("/api/v1/items/notes", { method: "POST", body: { note: "Water the tomatoes every evening." } })
    // "garden" isn't in it, so finding it there means it's embedded.
    await eventually(async () => (await member.json("/api/v1/items?q=garden")).body.items.some((item: { id: string }) => item.id === tomatoes.id) || undefined)
    await app.open(`${fresh.origin}/`)
    await expect(browser.locator(".item h3")).toHaveCount(2)
    await screen.getByLabel("Search your library").fill("kitten")
    await expect(browser.locator(".item h3")).toHaveCount(1)
    await expect(browser.locator(".item h3")).toContainText("Feeding schedule for the cat")
  })

  test("the admin deletes someone's account and their library", web, async ({ app, screen, browser, admin }) => {
    const name = `Leaving ${Date.now()}`
    const leaving = await signUp(admin.origin, uniqueEmail("leaving"), name)
    await leaving.json("/api/v1/items/notes", { method: "POST", body: { note: "Something of theirs" } })

    await inBrowser(browser, admin)
    await app.open("/admin")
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
    await app.open("/")
    await expect(screen.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()
    await expect(screen.getByRole("link", { name: "Admin" })).toHaveCount(0)
    await app.open("/admin")
    await expect(screen.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible()
  })
})
