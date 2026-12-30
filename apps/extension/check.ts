import { join } from "node:path"
import { expect, type Page } from "@playwright/test"
import { eventually, type Person } from "../e2e/support/aruvi.ts"
import { connect, type TestChrome, withExtension } from "./running.ts"
import { strings as t } from "./src/strings.ts"

/**
 * Tries the built extension in a real Chromium against a real Aruvi: signs
 * in, saves the page, files and tags it, and undoes it. Build it first.
 * `SHOTS=folder` keeps a picture of each step.
 */
const article = "Rivers of the Western Ghats"
const html = `<title>${article}</title><h1>${article}</h1><p id="members"></p><script>members.textContent = "Only signed-in readers see this."</script>`

const step = async (name: string, popup?: Page) => {
  if (popup !== undefined) {
    const outside = await popup.evaluate(() => {
      const account = document.querySelector("#account p")
      if (account !== null) account.textContent = "someone.with.a.long.address@example.com"
      return Array.from(document.querySelectorAll("main :not(.icon-button)")).filter((element) => element.getBoundingClientRect().right > document.body.clientWidth - 16 + 0.5).map((element) => element.outerHTML)
    })
    expect(outside, "Everything keeps the popup's 16px margin").toEqual([])
  }
  console.log(`✓ ${name}`)
  if (popup === undefined || process.env.SHOTS === undefined) return
  for (const colorScheme of ["dark", "light"] as const) {
    await popup.emulateMedia({ colorScheme })
    await popup.screenshot({ path: join(process.env.SHOTS, `${name} (${colorScheme}).png`) })
  }
}

const items = async (person: Person) => (await person.json("/api/v1/items")).body.items as Array<{ id: string; title: string; note: string; folderId: string | null; tags: Array<{ name: string }> }>

await withExtension(html, async (running) => {
  const { background, openPopup, page, person } = running
  const { body: { folder } } = await person.json("/api/v1/folders", { method: "POST", body: { name: "work/rivers" } })

  let popup = await openPopup()
  await popup.getByLabel(t.connect.address).fill("http://aruvi.example.com")
  await popup.getByRole("button", { name: t.connect.button }).click()
  await expect(popup.getByRole("alert")).toHaveText(t.errors.badAddress)
  await step("refuses an address without encryption", popup)

  await popup.close()
  await connect(running)
  const [saved] = await eventually(async () => {
    const found = await items(person)
    return found.length > 0 ? found : undefined
  }, 30_000)
  expect(saved).toMatchObject({ title: article })
  await step("signs in, closes the tab and saves the page")

  popup = await openPopup()
  await expect(popup.getByRole("heading")).toHaveText(t.saved.savedAgain)
  const arrow = await popup.getByLabel(t.saved.folder).evaluate((select) => {
    const own = select.parentElement!.querySelector("select ~ .icon")
    return {
      browsers: getComputedStyle(select).appearance !== "none",
      gap: own === null ? 0 : Math.round(document.body.clientWidth - own.getBoundingClientRect().right)
    }
  })
  expect(arrow, "The folder's arrow is on the popup's margin").toEqual({ browsers: false, gap: 16 })
  await popup.getByLabel(t.saved.folder).selectOption({ label: "work / rivers" })
  await expect.poll(async () => (await items(person))[0]!.folderId).toBe(folder.id)
  await popup.getByLabel(t.saved.tags).fill("Rivers, kaveri")
  await popup.getByLabel(t.saved.tags).press("Enter")
  await expect(popup.getByRole("listitem")).toHaveText(["kaveri", "rivers"])
  await popup.getByRole("button", { name: t.saved.removeTag("kaveri") }).click()
  await expect(popup.getByRole("listitem")).toHaveText(["rivers"])
  await popup.getByLabel(t.saved.note, { exact: true }).fill("For the trip")
  await expect(popup.getByRole("status")).toHaveText(t.saved.noteSaved)
  expect(await items(person)).toMatchObject([{ note: "For the trip", tags: [{ name: "rivers" }] }])
  await step("files, tags and notes what it saved", popup)

  await popup.getByLabel(t.saved.note, { exact: true }).fill("For the trip in June")
  await popup.close()
  await expect.poll(async () => (await items(person))[0]!.note).toBe("For the trip in June")
  await step("keeps a note when the popup closes right after")
  popup = await openPopup()
  await popup.getByRole("button", { name: t.saved.undo }).waitFor()

  const content = await eventually(async () => {
    const { body } = await person.json(`/api/v1/items/${saved!.id}`)
    return body.content?.includes("Only signed-in readers") ? body.content as string : undefined
  })
  expect(content).toContain("Only signed-in readers see this.")
  await step("sends the page as the browser shows it")

  await popup.getByRole("button", { name: t.saved.undo }).click()
  await expect(popup.getByRole("heading")).toHaveText(t.saved.undoneAgain)
  await step("undoes a save", popup)

  await background.evaluate(async (url) => {
    const { chrome } = globalThis as unknown as { chrome: TestChrome }
    const [tab] = await chrome.tabs.query({ url })
    chrome.contextMenus.onClicked.dispatch({ menuItemId: "selection", selectionText: "Two\nlines", pageUrl: url }, tab!)
  }, page)
  const note = await eventually(async () => (await items(person)).find((item) => item.note.startsWith(">")))
  expect(note).toMatchObject({ title: article, note: `> Two\n> lines\n\n[${article}](${page})` })
  await step("saves selected text as a note")

  await popup.setViewportSize({ width: 320, height: 144 })
  await popup.getByRole("button", { name: t.account.menu }).click()
  await expect(popup.getByRole("button", { name: t.account.disconnect })).toBeInViewport({ ratio: 1 })
  await step("opens the account menu", popup)
  await popup.getByRole("button", { name: t.account.disconnect }).click()
  await expect(popup.getByLabel(t.connect.address)).toHaveValue(person.origin)
  await step("disconnects", popup)
})
