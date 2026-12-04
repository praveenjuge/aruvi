import { expect, type Page } from "@playwright/test"

export const password = "test-password-123"

let counter = 0
/** A unique email so tests can create their own accounts. */
export const uniqueEmail = (label: string) => `${label}-${Date.now()}-${++counter}@aruvi.test`

export const signUp = async (page: Page, email: string, name = "Test Person") => {
  await page.goto("/signup")
  await page.getByLabel("Name").fill(name)
  await page.getByLabel("Email").fill(email)
  await page.getByLabel("Password").fill(password)
  await page.getByRole("button", { name: "Create account" }).click()
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible()
}
