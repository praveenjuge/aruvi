import { expect, test } from "@playwright/test"
import { password, signUp, uniqueEmail } from "./helpers.ts"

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
  await data.getByLabel("Password").fill("not-the-password")
  await data.getByRole("button", { name: "Delete forever" }).click()
  await expect(data.getByRole("alert")).toContainText("Invalid password")

  await data.getByLabel("Password").fill(password)
  await data.getByRole("button", { name: "Delete forever" }).click()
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
  await row.getByRole("button", { name: "Delete for good" }).click()
  await expect(page.getByText("Deleted Removed Person and their library.")).toBeVisible()
  await expect(page.getByRole("row").filter({ hasText: memberEmail })).toHaveCount(0)
})
