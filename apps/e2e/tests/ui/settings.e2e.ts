import { deviceTokens, password, requestDeviceCode, signIn } from "../../support/aruvi.ts"
import { asNewVisitor, describe, expect, signedIn, test, web } from "../../support/test.ts"

describe("settings", () => {
  signedIn("a person switches the app to German, then back to the browser's language", web, async ({ app, screen, browser }) => {
    await app.open("/settings")
    await screen.getByRole("combobox", { name: "Language" }).click()
    await screen.getByRole("option", { name: "Deutsch" }).click()
    await expect(screen.getByRole("link", { name: "Verbindungen" })).toBeVisible()
    expect(await browser.evaluate(() => document.documentElement.lang)).toBe("de")

    await screen.getByRole("combobox", { name: "Sprache" }).click()
    await screen.getByRole("option", { name: "Wie der Browser" }).click()
    await expect(screen.getByRole("link", { name: "Connections" })).toBeVisible()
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
    await screen.getByRole("button", { name: "Choose a file" }).setInputFiles({ name: "bookmarks.html", mimeType: "text/html", buffer: Buffer.from(bookmarks) })
    const toast = browser.locator(".toast").filter({ hasText: "Imported 1 link" })
    await expect(toast).toBeVisible()
    await screen.getByRole("link", { name: "Back to library" }).click()
    const sidebar = screen.getByRole("navigation", { name: "Library" })
    await expect(sidebar.getByRole("link", { name: "Reading" })).toBeVisible()
    await expect(sidebar.getByRole("link", { name: "longform" })).toBeVisible()

    await toast.getByRole("button", { name: "Undo" }).click()
    await expect(sidebar.getByRole("link", { name: "Reading" })).toHaveCount(0)
    await expect(screen.getByRole("heading", { name: "Nothing saved yet" })).toBeVisible()
  })

  signedIn("a person merges look-alike tags and clears ones used once, then undoes it", web, async ({ app, screen, browser, me }) => {
    await me.json("/api/v1/items/notes", { method: "POST", body: { note: "Grids", tags: ["design", "layout"] } })
    await me.json("/api/v1/items/notes", { method: "POST", body: { note: "Colour", tags: ["designs"] } })
    await app.open("/settings/tags")
    await expect(browser).toHaveURL(/\/tags$/)
    const suggestions = screen.getByRole("region", { name: "Suggestions" })
    await suggestions.getByRole("button", { name: "Merge into design" }).click()
    await expect(browser.locator(".toast").filter({ hasText: "Renamed the tag “designs” to “design”" })).toBeVisible()
    await expect(suggestions.getByText("These look like the same tag")).toHaveCount(0)

    await suggestions.getByRole("button", { name: "Remove it" }).click()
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
    await expect(storage.getByText(/^\d+ bytes$/).first()).toBeVisible()
    await expect(storage.getByRole("link", { name: "Open trash" })).toHaveCount(0)
  })

  test("a person downloads their library, then deletes their account", web, async ({ app, screen, browser, me }) => {
    await asNewVisitor(browser)
    await me.json("/api/v1/items/notes", { method: "POST", body: { note: "Packing list for the hills" } })
    await app.open("/settings/data")
    const save = async (format: string) => {
      await screen.getByRole("button", { name: "Export" }).click()
      return browser.waitForDownload(() => screen.getByRole("menuitem", { name: format }).click())
    }
    const markdown = await save("Markdown with files")
    expect(markdown.suggestedFilename).toMatch(/^aruvi-\d{4}-\d{2}-\d{2}\.tar\.gz$/)
    const bookmarks = await save("Bookmarks file")
    expect(bookmarks.suggestedFilename).toMatch(/^aruvi-bookmarks-.*\.html$/)

    await screen.getByRole("link", { name: "Account" }).click()
    await screen.getByRole("button", { name: "Delete account" }).click()
    const confirm = screen.getByRole("alertdialog", { name: "Delete your account?" })
    await confirm.getByLabel("Password").fill("typed by mistake")
    await confirm.getByRole("button", { name: "Cancel" }).click()
    await expect(confirm).toHaveCount(0)
    await screen.getByRole("button", { name: "Delete account" }).click()
    await confirm.getByRole("button", { name: "Delete forever" }).click()
    await expect(confirm.getByText("Enter your password")).toBeVisible()

    await confirm.getByLabel("Password").fill("not-the-password")
    await confirm.getByRole("button", { name: "Delete forever" }).click()
    await expect(confirm.getByText("Wrong password")).toBeVisible()

    await confirm.getByLabel("Password").fill(password)
    await confirm.getByRole("button", { name: "Delete forever" }).click()
    await expect(screen.getByRole("heading", { name: "Sign in to Aruvi" })).toBeVisible()

    await screen.getByLabel("Email").fill(me.email)
    await screen.getByLabel("Password").fill(password)
    await screen.getByRole("button", { name: "Sign in", exact: true }).click()
    await expect(screen.getByRole("alert")).toContainText("Wrong email or password")
  })

  signedIn("a person changes their password, which signs out their other devices and not this one", web, async ({ app, screen, browser, person }) => {
    await asNewVisitor(browser)
    const elsewhere = await signIn(app.baseUrl!, person.email)
    await app.open("/settings/account")
    const change = screen.getByRole("button", { name: "Change password" })
    await change.click()
    const section = screen.getByRole("dialog", { name: "Change password" })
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
    await expect(section).toHaveCount(0)
    expect((await elsewhere.fetch("/api/v1/items")).status).toBe(401)
    await browser.reload()
    await expect(change).toBeVisible()
  })

  signedIn("the theme follows the person's choice", web, async ({ app, screen, browser, person }) => {
    await app.open("/settings")
    const appearance = screen.getByRole("radiogroup", { name: "Theme" })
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
    await expect(screen.getByRole("button", { name: "Connect" })).toBeDisabled()
    await screen.getByRole("switch", { name: "I started this, and my device shows this code" }).click()
    await screen.getByRole("button", { name: "Connect" }).click()
    await expect(screen.getByRole("heading", { name: "Connected" })).toBeVisible()
    await deviceTokens(me.origin, code.device_code)

    await app.open(`/device?user_code=${code.user_code}`)
    await expect(screen.getByRole("alert")).toHaveText("That code isn't valid. Check it and try again.")

    await app.open("/settings/connections")
    const connected = screen.getByRole("region", { name: "Connected" })
    await expect(connected).toContainText("Aruvi CLI")
    await connected.getByRole("button", { name: "More for Aruvi CLI" }).click()
    await screen.getByRole("menuitem", { name: "Disconnect" }).click()
    await expect(connected).toContainText("Nothing connected yet")
  })

  signedIn("a person connects a script and a webhook from the same place, and removes the script", web, async ({ app, screen, person }) => {
    await app.open("/settings/connections")
    const connected = screen.getByRole("region", { name: "Connected" })
    await expect(connected).toContainText("Nothing connected yet")
    const connect = screen.getByRole("button", { name: "Connect", exact: true })
    await connect.click()
    await screen.getByRole("button", { name: /^App or script/ }).click()
    const making = screen.getByRole("dialog", { name: "Make an API token" })
    await making.getByLabel("Name").fill("Phone")
    await making.getByRole("button", { name: "Read only" }).click()
    await making.getByRole("button", { name: "Make token" }).click()
    const made = screen.getByRole("dialog", { name: "Copy your token now" })
    const token = (await made.getByText(/^aruvi_/).textContent())!
    const asScript = () => fetch(`${person.origin}/api/v1/items`, { headers: { authorization: `Bearer ${token}` } })
    expect((await asScript()).status).toBe(200)
    await made.getByRole("button", { name: "Done" }).click()
    await expect(connected.getByRole("listitem").filter({ hasText: "Phone" })).toContainText("Read only")

    await connect.click()
    await screen.getByRole("button", { name: /^Webhook/ }).click()
    await screen.getByLabel("Address").fill("https://hooks.example.com/aruvi")
    await screen.getByRole("button", { name: "Add webhook" }).click()
    await screen.getByRole("dialog", { name: "Copy the signing secret now" }).getByRole("button", { name: "Done" }).click()
    await expect(connected).toContainText("hooks.example.com/aruvi")

    await connected.getByRole("button", { name: "More for Phone" }).click()
    await screen.getByRole("menuitem", { name: "Delete token" }).click()
    await expect(connected.getByRole("listitem").filter({ hasText: "Phone" })).toHaveCount(0)
    expect((await asScript()).status).toBe(401)
  })

  test("a device that isn't wanted is cancelled", web, async ({ app, screen, me }) => {
    const code = await requestDeviceCode(me.origin)
    await app.open(code.verification_uri_complete)
    await screen.getByRole("button", { name: "Cancel" }).click()
    await expect(screen.getByRole("heading", { name: "Cancelled" })).toBeVisible()
    await app.open("/settings/connections")
    await expect(screen.getByRole("region", { name: "Connected" })).toContainText("Nothing connected yet")
  })
})
