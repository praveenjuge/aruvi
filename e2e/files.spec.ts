import { expect, test } from "@playwright/test"
import { signUp, uniqueEmail } from "./helpers.ts"

const pdf = Buffer.from(`%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 50>>stream
BT /F1 18 Tf 20 50 Td (Kaveri river delta) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF`)

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64"
)

test("uploads a PDF and an image, and finds the PDF by a phrase inside it", async ({ page }) => {
  await signUp(page, uniqueEmail("files"))
  const chooser = page.waitForEvent("filechooser")
  await page.getByRole("button", { name: "Upload images or PDFs" }).click()
  await (await chooser).setFiles([
    { name: "delta-notes.pdf", mimeType: "application/pdf", buffer: pdf },
    { name: "dot.png", mimeType: "image/png", buffer: png }
  ])
  await expect(page.locator(".item h3")).toHaveText(["dot", "delta notes"])
  await expect(page.locator(".item img[src^='/api/v1/files/']")).toHaveCount(1)

  await page.getByLabel("Search your library").fill("river delta")
  await expect(page.locator(".item h3")).toHaveText(["delta notes"])
  await page.getByRole("link", { name: "delta notes" }).click()
  await expect(page.locator(".pdf-viewer iframe")).toBeVisible()
})

test("refuses files that aren't images or PDFs", async ({ page }) => {
  await signUp(page, uniqueEmail("files"))
  const chooser = page.waitForEvent("filechooser")
  await page.getByRole("button", { name: "Upload images or PDFs" }).click()
  await (await chooser).setFiles([{ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") }])
  await expect(page.locator(".toast").filter({ hasText: "Only images and PDFs" })).toBeVisible()
})

test("a dropped PDF is found by a phrase inside it", async ({ page }) => {
  await signUp(page, uniqueEmail("drop"))
  const transfer = await page.evaluateHandle((bytes) => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(bytes)], "kaveri.pdf", { type: "application/pdf" }))
    return data
  }, [...pdf])
  await page.dispatchEvent(".library", "dragenter", { dataTransfer: transfer })
  await expect(page.locator(".library[data-drag-over]")).toHaveCount(1)
  await page.dispatchEvent(".library", "drop", { dataTransfer: transfer })
  await expect(page.locator(".item h3")).toHaveText(["kaveri"])
  await page.getByLabel("Search your library").fill("\"river delta\"")
  await expect(page.locator(".item h3")).toHaveText(["kaveri"])
})
