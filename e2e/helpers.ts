import { expect, type Page } from "@playwright/test"

export const password = "test-password-123"

let counter = 0
/** A unique email so tests can create their own accounts. */
export const uniqueEmail = (label: string) => `${label}-${Date.now()}-${++counter}@aruvi.test`

/**
 * The test server trusts loopback as a proxy, so a forwarded address makes
 * each test look like its own visitor to the rate limiter.
 */
const visitorIp = () => `198.18.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`

export const signUp = async (page: Page, email: string, name = "Test Person") => {
  await page.setExtraHTTPHeaders({ "x-forwarded-for": visitorIp() })
  await page.goto("/signup")
  await page.getByLabel("Name").fill(name)
  await page.getByLabel("Email").fill(email)
  await page.getByLabel("Password").fill(password)
  await page.getByRole("button", { name: "Create account" }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()
}
