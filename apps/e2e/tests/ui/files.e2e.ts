import { pdf, png } from "../../support/aruvi.ts"
import { describe, expect, signedIn, web } from "../../support/test.ts"

describe("images and PDFs", () => {
  signedIn("uploads a PDF and an image, and finds the PDF by a phrase inside it", web, async ({ app, screen, browser }) => {
    await app.open("/add")
    await screen.getByRole("button", { name: "Add files" }).setInputFiles([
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
    await screen.getByRole("button", { name: "More" }).click()
    await expect(screen.getByRole("menuitem", { name: "Download" })).toHaveAttribute("download", "delta-notes.pdf")
  })

  signedIn("a link's cover is picked from the page, uploaded, and undone", web, async ({ app, screen, browser, me }) => {
    const { body: { item } } = await me.json<{ item: { id: string } }>("/api/v1/items/links", { method: "POST", body: { url: `${app.baseUrl}/api/v1/kaveri` } })
    const logo = "https://images.example/kaveri.jpg"
    await me.json(`/api/v1/items/${item.id}`, { method: "PATCH", body: { coverUrl: logo } })
    await app.open(`/items/${item.id}`)
    await expect(browser.locator(".item-hero")).toHaveAttribute("src", logo)

    // There's no such page, so its fetch fails and can be tried again.
    await screen.getByRole("button", { name: "Try again" }).click()
    await expect(browser.locator(".toast").filter({ hasText: `Fetching “${app.baseUrl}/api/v1/kaveri” again` })).toBeVisible()

    await screen.getByRole("button", { name: "More" }).click()
    await screen.getByRole("menuitem", { name: "Change cover" }).click()
    const dialog = screen.getByRole("dialog", { name: "Cover" })
    await expect(dialog.getByRole("button", { name: "Image 1" })).toHaveAttribute("aria-pressed", "true")
    await dialog.getByRole("button", { name: "Upload image" }).setInputFiles([{ name: "kaveri.png", mimeType: "image/png", buffer: png }])
    await expect(dialog).toHaveCount(0)
    await expect(browser.locator(".item-hero")).toHaveAttribute("src", /^\/api\/v1\/files\//)
    await expect(browser.locator(".toast").filter({ hasText: "Changed the cover of" })).toBeVisible()
    await browser.locator(".toast").filter({ hasText: "Changed the cover of" }).getByRole("button", { name: "Undo" }).click()
    await expect(browser.locator(".item-hero")).toHaveAttribute("src", logo)

    await screen.getByRole("button", { name: "More" }).click()
    await screen.getByRole("menuitem", { name: "Change cover" }).click()
    await screen.getByRole("dialog", { name: "Cover" }).getByRole("button", { name: "Remove cover" }).click()
    await expect(browser.locator(".item-hero")).toHaveCount(0)
  })

  signedIn("refuses files that aren't images or PDFs", web, async ({ app, screen, browser }) => {
    await app.open("/add")
    await screen.getByRole("button", { name: "Add files" }).setInputFiles([{ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") }])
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
