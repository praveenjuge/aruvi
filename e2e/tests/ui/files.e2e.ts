import { pdf, png } from "../../support/aruvi.ts"
import { describe, expect, signedIn, web } from "../../support/test.ts"

describe("images and PDFs", () => {
  signedIn("uploads a PDF and an image, and finds the PDF by a phrase inside it", web, async ({ app, screen, browser }) => {
    await app.open("/")
    await screen.getByRole("button", { name: "Upload", exact: true }).setInputFiles([
      { name: "delta-notes.pdf", mimeType: "application/pdf", buffer: pdf },
      { name: "dot.png", mimeType: "image/png", buffer: png }
    ])
    await expect(browser.locator(".item h3")).toHaveText(["dot", "delta notes"])
    await expect(browser.locator(".item img[src^='/api/v1/files/']")).toHaveCount(1)

    await screen.getByLabel("Search your library").fill("river delta")
    await expect(browser.locator(".item h3")).toHaveText(["delta notes"])
    await screen.getByRole("link", { name: "delta notes" }).click()
    await expect(screen.getByRole("region", { name: "PDF" })).toBeVisible()
    await expect(screen.getByRole("toolbar", { name: "Item actions" }).getByRole("link", { name: "Download" })).toHaveAttribute("download", "delta-notes.pdf")
  })

  signedIn("refuses files that aren't images or PDFs", web, async ({ app, screen, browser }) => {
    await app.open("/")
    await screen.getByRole("button", { name: "Upload", exact: true }).setInputFiles([{ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") }])
    await expect(browser.locator(".toast").filter({ hasText: "Only images and PDFs" })).toBeVisible()
    await expect(screen.getByRole("heading", { name: "Nothing saved yet" })).toBeVisible()
  })

  signedIn("a dropped PDF is found by a phrase inside it", web, async ({ app, browser, screen }) => {
    await app.open("/")
    await expect(screen.getByRole("heading", { name: "Nothing saved yet" })).toBeVisible()
    await browser.evaluate((bytes) => {
      const data = new DataTransfer()
      data.items.add(new File([new Uint8Array(bytes)], "kaveri.pdf", { type: "application/pdf" }))
      const library = document.querySelector(".library")!
      library.dispatchEvent(new DragEvent("dragenter", { dataTransfer: data, bubbles: true, cancelable: true }))
      library.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }))
      return null
    }, [...pdf])
    await expect(browser.locator(".item h3")).toHaveText(["kaveri"])
    await screen.getByLabel("Search your library").fill("\"river delta\"")
    await expect(browser.locator(".item h3")).toHaveText(["kaveri"])
  })
})
