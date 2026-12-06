import { pdf, png } from "../../support/aruvi.ts"
import { describe, expect, signedIn, web } from "../../support/test.ts"

describe("images and PDFs", () => {
  signedIn("uploads a PDF and an image, and finds the PDF by a phrase inside it", web, async ({ app, screen, browser }) => {
    await app.open("/add")
    await screen.getByRole("button", { name: "Choose files" }).setInputFiles([
      { name: "delta-notes.pdf", mimeType: "application/pdf", buffer: pdf },
      { name: "dot.png", mimeType: "image/png", buffer: png }
    ])
    await expect(screen.getByRole("region", { name: "Just saved" }).getByRole("heading", { level: 3 })).toHaveCount(2)

    await screen.getByRole("link", { name: "Everything" }).click()
    await expect(browser.locator(".item h3")).toHaveText(["dot", "delta notes"])
    await expect(browser.locator(".item img[src^='/api/v1/files/']")).toHaveCount(1)

    await screen.getByLabel("Search your library").fill("river delta")
    await expect(browser.locator(".item h3")).toHaveText(["delta notes"])
    await screen.getByRole("link", { name: "delta notes" }).click()
    await expect(screen.getByRole("region", { name: "PDF" })).toBeVisible()
    await expect(screen.getByRole("toolbar", { name: "Item actions" }).getByRole("link", { name: "Download" })).toHaveAttribute("download", "delta-notes.pdf")
  })

  signedIn("refuses files that aren't images or PDFs", web, async ({ app, screen, browser }) => {
    await app.open("/add")
    await screen.getByRole("button", { name: "Choose files" }).setInputFiles([{ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") }])
    await expect(browser.locator(".toast").filter({ hasText: "Only images and PDFs" })).toBeVisible()
    await expect(screen.getByRole("region", { name: "Just saved" })).toHaveCount(0)
  })

  signedIn("a PDF dropped on the add page is found by a phrase inside it", web, async ({ app, browser, screen }) => {
    await app.open("/add")
    await expect(screen.getByLabel("Link or note")).toBeFocused()
    await browser.evaluate((bytes) => {
      const data = new DataTransfer()
      data.items.add(new File([new Uint8Array(bytes)], "kaveri.pdf", { type: "application/pdf" }))
      const composer = document.querySelector(".composer")!
      composer.dispatchEvent(new DragEvent("dragenter", { dataTransfer: data, bubbles: true, cancelable: true }))
      composer.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }))
      return null
    }, [...pdf])
    await expect(screen.getByRole("region", { name: "Just saved" }).getByRole("heading", { level: 3 })).toHaveText(["kaveri"])
    await screen.getByRole("link", { name: "Everything" }).click()
    await screen.getByLabel("Search your library").fill("\"river delta\"")
    await expect(browser.locator(".item h3")).toHaveText(["kaveri"])
  })
})
