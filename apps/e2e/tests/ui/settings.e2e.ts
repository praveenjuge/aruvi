import { deviceTokens, password, requestDeviceCode, signIn } from "../../support/aruvi.ts"
import { asNewVisitor, describe, expect, signedIn, test, web } from "../../support/test.ts"

describe("settings", () => {
  signedIn("a person switches the app to German, then back to the browser's language", web, async ({ app, screen, browser }) => {
    await app.open("/settings")
    await screen.getByRole("combobox", { name: "Language" }).click()
    await screen.getByRole("option", { name: "Deutsch" }).click()
    await expect(screen.getByRole("link", { name: "Einstellungen" }).first()).toBeVisible()
    expect(await browser.evaluate(() => document.documentElement.lang)).toBe("de")

    await screen.getByRole("combobox", { name: "Sprache" }).click()
    await screen.getByRole("option", { name: "Wie der Browser" }).click()
    await expect(screen.getByRole("link", { name: "Settings" }).first()).toBeVisible()
    expect(await browser.evaluate(() => document.documentElement.lang)).toBe("en")
  })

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

  signedIn("a person merges look-alike tags and clears ones used once, then undoes it", web, async ({ app, screen, browser, me }) => {
    await me.json("/api/v1/items/notes", { method: "POST", body: { note: "Grids", tags: ["design", "layout"] } })
    await me.json("/api/v1/items/notes", { method: "POST", body: { note: "Colour", tags: ["designs"] } })
    await app.open("/settings/tags")
    const similar = screen.getByRole("region", { name: "Look alike" })
    await similar.getByRole("button", { name: "Merge into design" }).click()
    await expect(browser.locator(".toast").filter({ hasText: "Renamed the tag “designs” to “design”" })).toBeVisible()
    await expect(similar).toHaveCount(0)

    const rare = screen.getByRole("region", { name: "Used once" })
    await rare.getByRole("button", { name: "Remove it" }).click()
    const toast = browser.locator(".toast").filter({ hasText: "Removed the tag “layout” from 1 item" })
    await expect(toast).toBeVisible()
    const all = screen.getByRole("region", { name: "All tags" })
    await expect(all.getByRole("link", { name: "layout" })).toHaveCount(0)
    await toast.getByRole("button", { name: "Undo" }).click()
    await expect(all.getByRole("link", { name: "layout" })).toBeVisible()
  })

  signedIn("a person sees how much room their library takes", web, async ({ app, screen, me }) => {
    await me.json("/api/v1/items/notes", { method: "POST", body: { note: "Seeds to buy in spring" } })
    await app.open("/settings/data")
    const storage = screen.getByRole("region", { name: "Storage" })
    await expect(storage.getByText("In Cloudflare R2")).toBeVisible()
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

  signedIn("a person changes their password, which signs out their other devices and not this one", web, async ({ app, screen, browser, person }) => {
    await asNewVisitor(browser)
    const elsewhere = await signIn(app.baseUrl!, person.email)
    await app.open("/settings/connections")
    const section = screen.getByRole("region", { name: "Password" })
    await section.getByRole("button", { name: "Change password" }).click()
    await section.getByLabel("Current password").fill("not-the-password")
    await section.getByLabel("New password").fill("short")
    await section.getByRole("button", { name: "Save password" }).click()
    await expect(section.getByText("Use at least 10 characters")).toBeVisible()
    await section.getByLabel("New password").fill("a-brand-new-password")
    await section.getByRole("button", { name: "Save password" }).click()
    await expect(section.getByText("That isn't your current password")).toBeVisible()
    expect((await elsewhere.fetch("/api/v1/items")).status).toBe(200)

    await section.getByLabel("Current password").fill(password)
    await section.getByRole("button", { name: "Save password" }).click()
    await expect(browser.locator(".toast").filter({ hasText: "Your password is changed" })).toBeVisible()
    await expect(section.getByLabel("New password")).toHaveCount(0)
    expect((await elsewhere.fetch("/api/v1/items")).status).toBe(401)
    await browser.reload()
    await expect(section.getByRole("button", { name: "Change password" })).toBeVisible()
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
})
