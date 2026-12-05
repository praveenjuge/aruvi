import { expect, password, signUp, test, uniqueEmail } from "./helpers.ts"

test.describe.configure({ mode: "serial" })
// These tests create the admin themselves, on an instance that is still on its first run.
test.use({ admin: false })

test("first run creates the admin, then sign out and back in", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-forwarded-for": "198.18.0.1" })
  await page.goto("/")
  await expect(page.getByRole("heading", { name: "Create the admin account" })).toBeVisible()
  await page.getByLabel("Name").fill("Admin")
  await page.getByLabel("Email").fill("admin@aruvi.test")
  await page.getByLabel("Password").fill(password)
  await page.getByRole("button", { name: "Create account" }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()

  await page.getByRole("button", { name: "Sign out" }).click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByRole("heading", { name: "Sign in to Aruvi" })).toBeVisible()

  await page.getByLabel("Email").fill("admin@aruvi.test")
  await page.getByLabel("Password").fill("not-the-password")
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("alert")).toContainText("Invalid email or password")

  await page.getByLabel("Password").fill(password)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()
})

test("a second person can sign up from the sign-in page", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-forwarded-for": "198.18.0.2" })
  await page.goto("/login")
  await page.getByRole("link", { name: "Create an account" }).click()
  await expect(page).toHaveURL(/\/signup$/)
  await signUp(page, uniqueEmail("member"))
})
