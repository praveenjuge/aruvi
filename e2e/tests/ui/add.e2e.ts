import { png } from "../../support/aruvi.ts"
import { describe, expect, signedIn, web } from "../../support/test.ts"

describe("the add page", () => {
  signedIn("saves a note, links and an image into one folder with tags", web, async ({ app, screen, person }) => {
    await person.json("/api/v1/folders", { method: "POST", body: { name: "Trips" } })
    await app.open("/")
    await screen.getByRole("link", { name: "Add", exact: true }).click()
    await expect(screen.getByRole("heading", { level: 1, name: "Add" })).toBeVisible()

    const text = screen.getByLabel("Link or note")
    await expect(text).toBeFocused()
    await screen.getByRole("combobox", { name: "Folder" }).click()
    await screen.getByRole("option", { name: "Trips" }).click()
    await screen.getByLabel("Tags").fill("Kaveri, falls")
    await text.fill("Hogenakkal plan\n\nTake the coracle early.")
    await text.press("ControlOrMeta+Enter")
    await expect(text).toHaveValue("")
    const saved = screen.getByRole("region", { name: "Just saved" })
    await expect(saved.getByRole("heading", { level: 3 })).toHaveText(["Hogenakkal plan"])

    await text.fill("https://example.com/one\nhttps://example.com/two")
    await screen.getByRole("button", { name: "Save" }).click()
    await expect(saved.getByRole("heading", { level: 3 })).toHaveCount(3)

    await screen.getByRole("button", { name: "Choose files" }).setInputFiles([{ name: "river.png", mimeType: "image/png", buffer: png }])
    await expect(saved.getByRole("heading", { level: 3 }).first()).toHaveText("river")

    const { body } = await person.json("/api/v1/items?q=folder:trips%20tag:kaveri")
    expect(body.total).toBe(4)
  })
})
