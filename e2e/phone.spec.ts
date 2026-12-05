import { expect, signUp, test, uniqueEmail } from "./helpers.ts"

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

test("the installed app is in the share sheet, and saves what's shared", async ({ page }) => {
  await signUp(page, uniqueEmail("share"))
  const manifest = await (await page.request.get("/manifest.webmanifest")).json()
  expect(manifest.share_target).toMatchObject({ action: "/share", method: "GET" })
  for (const icon of manifest.icons) expect((await page.request.get(icon.src)).ok()).toBe(true)

  // Apps often share a link inside the text, rather than as the URL.
  await page.goto(`/share?title=Recipe&text=${encodeURIComponent("Try this http://127.0.0.1:9/dosa.")}`)
  await expect(page).toHaveURL(/\/items\//)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("http://127.0.0.1:9/dosa")
  await expect(page.locator(".toast").filter({ hasText: "Saved" })).toBeVisible()

  await page.goto(`/share?title=${encodeURIComponent("Shopping")}&text=${encodeURIComponent("Cardamom and jaggery")}`)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Shopping")
  await expect(page.getByRole("textbox", { name: "Note" })).toHaveValue("Cardamom and jaggery")
})
