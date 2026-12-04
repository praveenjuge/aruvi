import { expect, type Page, test } from "@playwright/test"
import { signUp, uniqueEmail } from "./helpers.ts"

const palette = async (page: Page, text: string) => {
  await page.keyboard.press("ControlOrMeta+k")
  const input = page.getByRole("dialog", { name: "Commands" }).getByRole("combobox")
  await expect(input).toBeFocused()
  await input.fill(text)
}

test.beforeEach(async ({ page }) => {
  await signUp(page, uniqueEmail("library"))
})

test("a note is saved, edited, tagged, searched and found", async ({ page }) => {
  await palette(page, "Waterfall trip")
  await page.getByRole("option", { name: "New note “Waterfall trip”" }).click()
  await expect(page).toHaveURL(/\/items\/.+\?edit=note/)
  await expect(page.locator("#note-editor")).toBeFocused()
  await page.locator("#note-editor").fill("Take the **coracle** at Hogenakkal")
  await expect(page.locator(".note-preview strong")).toHaveText("coracle")
  await page.locator("#note-editor").press("ControlOrMeta+Enter")
  await expect(page.getByRole("status").or(page.locator(".toast")).filter({ hasText: "Edited the note" })).toBeVisible()

  await page.getByLabel("Add a tag").fill("Trips")
  await page.getByLabel("Add a tag").press("Enter")
  await expect(page.locator(".tag-person").filter({ hasText: "trips" })).toBeVisible()

  await page.getByRole("link", { name: "Everything" }).first().click()
  await page.getByLabel("Search your library").fill("coracle")
  await expect(page.locator(".item h3")).toHaveText(["Waterfall trip"])
  await page.getByLabel("Search your library").fill("tag:trips")
  await expect(page.getByRole("list", { name: "Filters" })).toContainText("tag: trips")
  await expect(page.locator(".item h3")).toHaveText(["Waterfall trip"])
  await page.getByLabel("Search your library").fill("tag:nothing")
  await expect(page.getByText("No matches")).toBeVisible()
})

test("folders, moving with the keyboard, trash and undo", async ({ page }) => {
  for (const title of ["First", "Second"]) {
    await palette(page, title)
    await page.getByRole("option", { name: `New note “${title}”` }).click()
    await expect(page).toHaveURL(/\/items\//)
  }
  await page.goto("/")
  await page.getByRole("button", { name: "New folder" }).click()
  await page.locator("#folder-name").fill("Plans")
  await page.locator("#folder-name").press("Enter")
  await expect(page).toHaveURL(/\/folders\//)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Plans")

  await page.getByRole("link", { name: "Everything" }).first().click()
  await expect(page.locator(".item h3")).toHaveText(["Second", "First"])
  await page.locator("main").click({ position: { x: 5, y: 5 } })
  await page.keyboard.press("j")
  await expect(page.locator(".item[data-focused='true'] h3")).toHaveText("Second")
  await page.keyboard.press("m")
  await page.getByRole("dialog", { name: "Commands" }).getByRole("combobox").fill("pla")
  await page.keyboard.press("Enter")
  await expect(page.locator(".toast").filter({ hasText: "Moved" })).toBeVisible()

  await page.keyboard.press("j")
  await expect(page.locator(".item[data-focused='true'] h3")).toHaveText("First")
  await page.keyboard.press("#")
  await expect(page.locator(".item h3")).toHaveText(["Second"])
  await page.keyboard.press("ControlOrMeta+z")
  await expect(page.locator(".item h3")).toHaveText(["Second", "First"])

  await page.getByRole("link", { name: "Activity" }).click()
  await expect(page.locator(".activity-summary").first()).toHaveText("Undid: Moved “First” to the trash")
})

test("bulk select with x and archive", async ({ page }) => {
  for (const title of ["One", "Two", "Three"]) {
    await palette(page, title)
    await page.getByRole("option", { name: `New note “${title}”` }).click()
    await expect(page).toHaveURL(/\/items\//)
  }
  await page.goto("/")
  await page.locator("main").click({ position: { x: 5, y: 5 } })
  await page.keyboard.press("j")
  await page.keyboard.press("x")
  await page.keyboard.press("j")
  await page.keyboard.press("x")
  await expect(page.getByRole("toolbar", { name: "2 selected" })).toBeVisible()
  await page.getByRole("button", { name: "Archive", exact: true }).click()
  await expect(page.locator(".item h3")).toHaveText(["One"])
  await page.getByRole("link", { name: "Archive" }).click()
  await expect(page.locator(".item h3")).toHaveText(["Three", "Two"])
})

test("pasting a link anywhere saves it", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await page.locator("main").click({ position: { x: 5, y: 5 } })
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.setData("text/plain", "http://127.0.0.1:9/pasted-page")
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }))
  })
  await expect(page.locator(".item")).toHaveCount(1)
  await expect(page.locator(".toast").filter({ hasText: "Saved" })).toBeVisible()
})
