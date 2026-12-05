import { expect, password, signUp, test, uniqueEmail } from "./helpers.ts"

test("a person imports their browser's bookmarks, then undoes it", async ({ page }) => {
  await signUp(page, uniqueEmail("importing"))
  await page.goto("/settings")
  const bookmarks = [
    "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
    "<DL><p>",
    "  <DT><H3>Reading</H3>",
    "  <DL><p>",
    "    <DT><A HREF=\"http://127.0.0.1:9/essay\" TAGS=\"longform\">An essay</A>",
    "  </DL><p>",
    "</DL><p>"
  ].join("\n")
  const chooser = page.waitForEvent("filechooser")
  await page.getByRole("region", { name: "Your data" }).getByRole("button", { name: "Import bookmarks" }).click()
  await (await chooser).setFiles({ name: "bookmarks.html", mimeType: "text/html", buffer: Buffer.from(bookmarks) })
  const toast = page.locator(".toast").filter({ hasText: "Imported 1 link" })
  await expect(toast).toBeVisible()
  const sidebar = page.locator(".sidebar")
  await expect(sidebar.getByRole("link", { name: "Reading" })).toBeVisible()
  await expect(sidebar.getByRole("link", { name: "longform" })).toBeVisible()

  await toast.getByRole("button", { name: "Undo" }).click()
  await expect(sidebar.getByRole("link", { name: "Reading" })).toHaveCount(0)
  await page.getByRole("link", { name: "Everything" }).click()
  await expect(page.getByRole("heading", { name: "Nothing saved yet" })).toBeVisible()
})

test("a person downloads their library, then deletes their account", async ({ page }) => {
  const email = uniqueEmail("leaving")
  await signUp(page, email)
  const origin = new URL(page.url()).origin
  await page.request.post("/api/v1/items/notes", { headers: { origin }, data: { note: "Packing list for the hills" } })

  await page.goto("/settings")
  const data = page.getByRole("region", { name: "Your data" })
  const markdown = page.waitForEvent("download")
  await data.getByRole("link", { name: "Markdown with files" }).click()
  expect((await markdown).suggestedFilename()).toMatch(/^aruvi-\d{4}-\d{2}-\d{2}\.tar\.gz$/)
  const bookmarks = page.waitForEvent("download")
  await data.getByRole("link", { name: "Bookmarks file" }).click()
  expect((await bookmarks).suggestedFilename()).toMatch(/^aruvi-bookmarks-.*\.html$/)

  await data.getByRole("button", { name: "Delete account" }).click()
  const confirm = page.getByRole("alertdialog", { name: "Delete your account?" })
  await confirm.getByLabel("Password").fill("not-the-password")
  await confirm.getByRole("button", { name: "Delete forever" }).click()
  await expect(confirm.getByRole("alert")).toContainText("Invalid password")

  await confirm.getByLabel("Password").fill(password)
  await confirm.getByRole("button", { name: "Delete forever" }).click()
  await expect(page.getByRole("heading", { name: "Sign in to Aruvi" })).toBeVisible()

  await page.getByLabel("Email").fill(email)
  await page.getByLabel("Password").fill(password)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("alert")).toContainText("Invalid email or password")
})

test("the admin deletes someone's account", async ({ browser }) => {
  const member = await browser.newPage()
  const memberEmail = uniqueEmail("removed")
  await signUp(member, memberEmail, "Removed Person")
  await member.close()

  const page = await browser.newPage()
  await page.setExtraHTTPHeaders({ "x-forwarded-for": "198.18.9.2" })
  await page.goto("/login")
  await page.getByLabel("Email").fill("admin@aruvi.test")
  await page.getByLabel("Password").fill(password)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()
  await page.goto("/admin")
  const row = page.getByRole("row").filter({ hasText: memberEmail })
  await row.getByRole("button", { name: "Delete Removed Person" }).click()
  await page.getByRole("alertdialog", { name: "Delete Removed Person?" }).getByRole("button", { name: "Delete for good" }).click()
  await expect(page.getByText("Deleted Removed Person and their library.")).toBeVisible()
  await expect(page.getByRole("row").filter({ hasText: memberEmail })).toHaveCount(0)
})
