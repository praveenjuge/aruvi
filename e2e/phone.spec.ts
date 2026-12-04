import { expect, test } from "@playwright/test"
import { signUp, uniqueEmail } from "./helpers.ts"

test("the library works on a phone", async ({ page }) => {
  await signUp(page, uniqueEmail("phone"))
  await expect(page.locator(".sidebar")).not.toBeInViewport()
  await page.getByRole("button", { name: "Menu" }).click()
  await expect(page.locator(".sidebar")).toBeInViewport()
  await page.screenshot({ path: "test-results/phone-menu.png" })
  await page.getByRole("link", { name: "Archive" }).click()
  await expect(page).toHaveURL(/\/archive$/)
  await expect(page.locator(".sidebar")).not.toBeInViewport()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  expect(overflow).toBe(false)
  await page.screenshot({ path: "test-results/phone-archive.png" })
})
