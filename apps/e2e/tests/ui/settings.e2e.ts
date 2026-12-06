import { aiKey } from "../../support/ai.ts"
import { deviceTokens, password, requestDeviceCode } from "../../support/aruvi.ts"
import { asNewVisitor, describe, expect, signedIn, test, web } from "../../support/test.ts"

describe("settings", () => {
  signedIn("a person imports their browser's bookmarks, then undoes it", web, async ({ app, screen, browser }) => {
    await app.open("/settings/data")
    const bookmarks = [
      "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
      "<DL><p>",
      "  <DT><H3>Reading</H3>",
      "  <DL><p>",
      "    <DT><A HREF=\"http://127.0.0.1:9/essay\" TAGS=\"longform\">An essay</A>",
      "  </DL><p>",
      "</DL><p>"
    ].join("\n")
    const data = screen.getByRole("region", { name: "Your data" })
    await data.getByRole("button", { name: "Import bookmarks" }).setInputFiles({ name: "bookmarks.html", mimeType: "text/html", buffer: Buffer.from(bookmarks) })
    const toast = browser.locator(".toast").filter({ hasText: "Imported 1 link" })
    await expect(toast).toBeVisible()
    const sidebar = screen.getByRole("navigation", { name: "Library" })
    await expect(sidebar.getByRole("link", { name: "Reading" })).toBeVisible()
    await expect(sidebar.getByRole("link", { name: "longform" })).toBeVisible()

    await toast.getByRole("button", { name: "Undo" }).click()
    await expect(sidebar.getByRole("link", { name: "Reading" })).toHaveCount(0)
    await screen.getByRole("link", { name: "Everything" }).click()
    await expect(screen.getByRole("heading", { name: "Nothing saved yet" })).toBeVisible()
  })

  signedIn("a person sees how much room their library takes", web, async ({ app, screen, me }) => {
    await me.json("/api/v1/items/notes", { method: "POST", body: { note: "Seeds to buy in spring" } })
    await app.open("/settings/data")
    const storage = screen.getByRole("region", { name: "Storage" })
    await expect(storage.getByText("On this server")).toBeVisible()
    await expect(storage.getByText(/^1 · \d+ bytes$/)).toBeVisible()
    await expect(storage.getByText("In the trash")).toHaveCount(0)
  })

  test("a person downloads their library, then deletes their account", web, async ({ app, screen, browser, me }) => {
    await asNewVisitor(browser)
    await me.json("/api/v1/items/notes", { method: "POST", body: { note: "Packing list for the hills" } })
    await app.open("/settings/data")
    const data = screen.getByRole("region", { name: "Your data" })
    const markdown = await browser.waitForDownload(() => data.getByRole("link", { name: "Markdown with files" }).click())
    expect(markdown.suggestedFilename).toMatch(/^aruvi-\d{4}-\d{2}-\d{2}\.tar\.gz$/)
    const bookmarks = await browser.waitForDownload(() => data.getByRole("link", { name: "Bookmarks file" }).click())
    expect(bookmarks.suggestedFilename).toMatch(/^aruvi-bookmarks-.*\.html$/)

    // Cancel forgets the password, and an empty one never reaches the server.
    await data.getByRole("button", { name: "Delete account" }).click()
    const confirm = screen.getByRole("alertdialog", { name: "Delete your account?" })
    await confirm.getByLabel("Password").fill("typed by mistake")
    await confirm.getByRole("button", { name: "Cancel" }).click()
    await expect(confirm).toHaveCount(0)
    await data.getByRole("button", { name: "Delete account" }).click()
    await confirm.getByRole("button", { name: "Delete forever" }).click()
    await expect(confirm.getByText("Enter your password")).toBeVisible()

    await confirm.getByLabel("Password").fill("not-the-password")
    await confirm.getByRole("button", { name: "Delete forever" }).click()
    await expect(confirm.getByText("Invalid password")).toBeVisible()

    await confirm.getByLabel("Password").fill(password)
    await confirm.getByRole("button", { name: "Delete forever" }).click()
    await expect(screen.getByRole("heading", { name: "Sign in to Aruvi" })).toBeVisible()

    await screen.getByLabel("Email").fill(me.email)
    await screen.getByLabel("Password").fill(password)
    await screen.getByRole("button", { name: "Sign in", exact: true }).click()
    await expect(screen.getByRole("alert")).toContainText("Invalid email or password")
  })

  signedIn("the theme follows the person's choice", web, async ({ app, screen, browser, person }) => {
    await app.open("/settings")
    const appearance = screen.getByRole("radiogroup", { name: "Appearance" })
    await expect(appearance.getByRole("radio", { name: "System" })).toBeChecked()
    await appearance.getByRole("radio", { name: "Dark" }).click()
    await expect.poll(() => browser.evaluate(() => document.documentElement.dataset.theme ?? null)).toBe("dark")
    // The page shows the theme at once; reload only once the server has it.
    await expect.poll(async () => (await person.json("/api/v1/me/settings")).body.theme).toBe("dark")
    await browser.reload()
    await expect(appearance.getByRole("radio", { name: "Dark" })).toBeChecked()
    await expect.poll(() => browser.evaluate(() => document.documentElement.dataset.theme ?? null)).toBe("dark")
    await appearance.getByRole("radio", { name: "Light" }).click()
    await expect.poll(() => browser.evaluate(() => document.documentElement.dataset.theme ?? null)).toBe("light")
  })

  test("a device connects with a typed code, shows up, and is disconnected", web, async ({ app, screen, me }) => {
    const code = await requestDeviceCode(me.origin)
    await app.open("/device")
    await screen.getByLabel("Code").fill("NOPE-NOPE")
    await screen.getByRole("button", { name: "Continue" }).click()
    await expect(screen.getByRole("alert")).toHaveText("That code isn't valid. Check it and try again.")

    await screen.getByLabel("Code").fill(code.user_code)
    await screen.getByRole("button", { name: "Continue" }).click()
    await expect(screen.getByRole("heading", { name: "Connect Aruvi CLI?" })).toBeVisible()
    await expect(screen.getByLabel("Code")).toHaveText(code.user_code)
    await screen.getByRole("button", { name: "Connect" }).click()
    await expect(screen.getByRole("heading", { name: "Connected" })).toBeVisible()
    await deviceTokens(me.origin, code.device_code)

    // A used code can't connect again.
    await app.open(`/device?user_code=${code.user_code}`)
    await expect(screen.getByRole("alert")).toHaveText("That code isn't valid. Check it and try again.")

    await app.open("/settings/connections")
    const agents = screen.getByRole("region", { name: "Agents" })
    await expect(agents).toContainText("Aruvi CLI")
    await agents.getByRole("button", { name: "Disconnect Aruvi CLI" }).click()
    await expect(agents).toContainText("No agents connected")
  })

  test("a device that isn't wanted is cancelled", web, async ({ app, screen, me }) => {
    const code = await requestDeviceCode(me.origin)
    await app.open(code.verification_uri_complete)
    await screen.getByRole("button", { name: "Cancel" }).click()
    await expect(screen.getByRole("heading", { name: "Cancelled" })).toBeVisible()
    await app.open("/settings/connections")
    await expect(screen.getByRole("region", { name: "Agents" })).toContainText("No agents connected")
  })

  test("a member brings their own AI, and new notes get summaries and tags", web, async ({ app, screen, services, me }) => {
    await app.open("/settings/ai")
    const ai = screen.getByRole("region", { name: "Your AI" })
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

    const { body } = await me.json("/api/v1/items/notes", { method: "POST", body: { note: "Feeding schedule for the cat: wet food in the morning." } })
    await app.open(`/items/${body.item.id}`)
    await expect(screen.getByRole("region", { name: "Summary" })).toContainText("How and when to feed a cat each day.", { timeout: 15_000 })
    // Tags only AI added can be kept as the person's own.
    await screen.getByRole("button", { name: "Make cats one of your tags" }).click()
    await expect(screen.getByRole("button", { name: "Remove the tag cats" })).toBeVisible()

    await app.open("/settings/ai")
    await ai.getByRole("button", { name: "Remove" }).click()
    await expect(ai.getByRole("button", { name: "Set up AI" })).toBeVisible()
  })
})
