import type { Browser } from "@e2e-dev/web"
import type { Screen } from "e2e"
import { describe, expect, signedIn, test, web } from "../../support/test.ts"

const palette = async (browser: Browser, screen: Screen, text: string) => {
  // The shortcut works once the app has drawn its sidebar, not when the page has merely loaded.
  await expect(browser.locator(".sidebar .nav-link").first()).toBeVisible()
  await browser.keyboard.press("ControlOrMeta+k")
  const input = screen.getByRole("dialog", { name: "Commands" }).getByRole("combobox")
  await expect(input).toBeFocused()
  await input.fill(text)
}

const focusLibrary = (browser: Browser) => browser.locator("main").click({ position: { x: 5, y: 5 } })

const titles = (browser: Browser) => browser.locator(".item h3")

/** Right-clicks an item's title. The runner has no right button, so this sends the event a right click does. */
const rightClick = (browser: Browser, title: string) =>
  browser.evaluate((title) => {
    const heading = [...document.querySelectorAll(".item h3")].find((h) => h.textContent === title)
    if (heading === undefined) return false
    const box = heading.getBoundingClientRect()
    return heading.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: box.x + 4, clientY: box.y + 4 }))
  }, title)

const pickView = async (browser: Browser, screen: Screen, label: string) => {
  await screen.getByRole("button", { name: "View", exact: true }).click()
  await screen.getByRole("menuitemradio", { name: label, exact: true }).click()
  await browser.keyboard.press("Escape")
  await expect(screen.getByRole("menu")).toHaveCount(0)
}

describe("the library", () => {
  signedIn("what's saved or changed elsewhere shows up on an open page by itself", web, async ({ app, browser, me }) => {
    await app.open("/")
    // The page has drawn an empty library first, so what follows can't come from loading it.
    await expect(browser.locator(".empty-state")).toBeVisible()
    const { body: { item } } = await me.json("/api/v1/items/notes", { method: "POST", body: { note: "Kurinji in bloom" } })
    await expect(titles(browser)).toHaveText(["Kurinji in bloom"])
    await me.json(`/api/v1/items/${item.id}`, { method: "PATCH", body: { title: "Kurinji, once in twelve years" } })
    await expect(titles(browser)).toHaveText(["Kurinji, once in twelve years"])
  })

  signedIn("a note is saved from the palette, edited, tagged, searched and found", web, async ({ app, screen, browser }) => {
    await app.open("/")
    await palette(browser, screen, "Waterfall trip")
    await screen.getByRole("option", { name: "New note “Waterfall trip”" }).click()
    await expect(browser).toHaveURL(/\/items\/.+\?edit=note/)
    const editor = browser.locator("#note-editor")
    await expect(editor).toBeFocused()
    await editor.fill("Take the **coracle** at Hogenakkal")
    await editor.press("ControlOrMeta+Enter")
    await expect(browser.locator(".toast").filter({ hasText: "Edited the note" })).toBeVisible()
    await expect(editor).toHaveCount(0)
    await expect(browser.locator(".note-page strong")).toHaveText("coracle")

    await screen.getByRole("button", { name: "Add a tag" }).click()
    const tag = screen.getByRole("combobox", { name: "Add a tag" })
    await expect(tag).toBeFocused()
    await tag.fill("Trips")
    await tag.press("Enter")
    await expect(browser.locator(".tag-person").filter({ hasText: "trips" })).toBeVisible()

    await screen.getByRole("link", { name: "Everything" }).first().click()
    const search = screen.getByLabel("Search your library")
    await search.fill("coracle")
    await expect(titles(browser)).toHaveText(["Waterfall trip"])
    await search.fill("tag:trips")
    await expect(screen.getByRole("list", { name: "Filters" })).toContainText("tag: trips")
    await expect(titles(browser)).toHaveText(["Waterfall trip"])
    await screen.getByRole("button", { name: "Remove tag trips" }).click()
    await expect(search).toHaveValue("")
    await search.fill("tag:nothing")
    await expect(screen.getByText("No matches")).toBeVisible()

    await screen.getByRole("navigation", { name: "Library" }).getByRole("link", { name: "trips" }).click()
    await expect(titles(browser)).toHaveText(["Waterfall trip"])
  })

  test("an empty library invites a first save, and links are kept by type", web, async ({ app, screen, browser, me }) => {
    await app.open("/")
    await expect(screen.getByRole("heading", { name: "Nothing saved yet" })).toBeVisible()
    await me.json("/api/v1/items/links", { method: "POST", body: { url: "http://127.0.0.1:9/a-link" } })
    await me.json("/api/v1/items/notes", { method: "POST", body: { title: "A note", note: "Text" } })
    await expect(titles(browser)).toHaveCount(2)

    await pickView(browser, screen, "Notes")
    await expect(titles(browser)).toHaveText(["A note"])
    await pickView(browser, screen, "Links")
    await expect(titles(browser)).toHaveCount(1)
    await expect(titles(browser)).not.toHaveText(["A note"])
    await pickView(browser, screen, "All")
    await expect(titles(browser)).toHaveCount(2)

    await pickView(browser, screen, "List")
    await expect(browser.locator(".item-list")).toBeVisible()
    await browser.reload()
    await expect(browser.locator(".item-list")).toBeVisible()
  })

  test("folders are made, filled with the keyboard, renamed and deleted", web, async ({ app, screen, browser, me }) => {
    for (const note of ["First", "Second"]) await me.json("/api/v1/items/notes", { method: "POST", body: { note } })
    await app.open("/")
    await screen.getByRole("button", { name: "New folder" }).click()
    await screen.getByRole("dialog").getByRole("textbox").fill("Plans")
    await screen.getByRole("dialog").getByRole("textbox").press("Enter")
    await expect(browser).toHaveURL(/\/folders\//)
    await expect(screen.getByRole("heading", { level: 1 })).toHaveText("Plans")
    await expect(screen.getByText("Empty folder")).toBeVisible()

    await screen.getByRole("link", { name: "Everything" }).first().click()
    await expect(titles(browser)).toHaveText(["Second", "First"])
    await focusLibrary(browser)
    await browser.keyboard.press("j")
    await expect(browser.locator(".item[data-focused='true'] h3")).toHaveText("Second")
    await browser.keyboard.press("m")
    await screen.getByRole("dialog", { name: "Commands" }).getByRole("combobox").fill("pla")
    await browser.keyboard.press("Enter")
    await expect(browser.locator(".toast").filter({ hasText: "Moved" })).toBeVisible()

    const sidebar = screen.getByRole("navigation", { name: "Library" })
    await sidebar.getByRole("link", { name: "Plans" }).click()
    await expect(titles(browser)).toHaveText(["Second"])

    await sidebar.getByRole("button", { name: "Actions for Plans" }).click()
    await screen.getByRole("menuitem", { name: "Rename" }).click()
    await screen.getByRole("dialog").getByRole("textbox").fill("Trips")
    await screen.getByRole("dialog").getByRole("textbox").press("Enter")
    await expect(screen.getByRole("heading", { level: 1 })).toHaveText("Trips")

    await sidebar.getByRole("button", { name: "Actions for Trips" }).click()
    await screen.getByRole("menuitem", { name: "New folder inside" }).click()
    await screen.getByRole("dialog").getByRole("textbox").fill("Hills")
    await screen.getByRole("dialog").getByRole("textbox").press("Enter")
    await expect(screen.getByRole("heading", { level: 1 })).toHaveText("Hills")
    await expect(sidebar.getByRole("link", { name: "Hills" })).toBeVisible()

    await sidebar.getByRole("button", { name: "Actions for Trips" }).click()
    await screen.getByRole("menuitem", { name: "Delete folder" }).click()
    await expect(sidebar.getByRole("link", { name: "Trips" })).toHaveCount(0)
    await expect(sidebar.getByRole("link", { name: "Hills" })).toBeVisible()
    await focusLibrary(browser)
    await browser.keyboard.press("ControlOrMeta+z")
    await expect(sidebar.getByRole("link", { name: "Trips" })).toBeVisible()
  })

  test("a menu opens beside its button, the first time and the next", web, async ({ app, screen, browser, me }) => {
    await me.json("/api/v1/folders", { method: "POST", body: { name: "Plans" } })
    await app.open("/folders")
    const sidebar = screen.getByRole("navigation", { name: "Library" })
    const page = screen.getByRole("main")
    const buttons = [
      sidebar.getByRole("button", { name: "Actions for Plans" }),
      page.getByRole("button", { name: "Actions for Plans" }),
      page.getByRole("button", { name: "View", exact: true })
    ]
    for (const button of [...buttons, ...buttons]) {
      await button.hover()
      const from = (await button.boundingBox())!
      await button.click()
      const menu = screen.getByRole("menu")
      await expect(menu).toBeVisible()
      const to = (await menu.boundingBox())!
      const gap = Math.max(to.x - (from.x + from.width), from.x - (to.x + to.width), to.y - (from.y + from.height), from.y - (to.y + to.height))
      expect(gap).toBeLessThan(12)
      await browser.keyboard.press("Escape")
      await expect(menu).toHaveCount(0)
    }
  })

  test("the sidebar has the five most used folders and tags, and their pages have them all", web, async ({ app, screen, me }) => {
    for (const n of [1, 2, 3, 4, 5, 6]) {
      const { body } = await me.json("/api/v1/folders", { method: "POST", body: { name: `Folder ${n}` } })
      for (let i = 0; i < n; i++) await me.json("/api/v1/items/notes", { method: "POST", body: { note: `${n} ${i}`, folderId: body.folder.id, tags: [`tag${n}`] } })
    }
    await app.open("/")
    const sidebar = screen.getByRole("navigation", { name: "Library" })
    await expect(sidebar.getByRole("link", { name: /^Folder \d/ })).toHaveText([/Folder 6/, /Folder 5/, /Folder 4/, /Folder 3/, /Folder 2/])
    await expect(sidebar.getByRole("link", { name: /^tag\d/ })).toHaveText([/tag6/, /tag5/, /tag4/, /tag3/, /tag2/])
    await sidebar.getByRole("link", { name: "Folders" }).click()
    await expect(screen.getByRole("main").getByRole("link", { name: "Folder 1" })).toBeVisible()
    await sidebar.getByRole("link", { name: "Tags" }).click()
    await expect(screen.getByRole("region", { name: "All tags" }).getByRole("link", { name: "tag1" })).toBeVisible()
  })

  test("a search is saved as a smart folder that keeps up and can be edited", web, async ({ app, screen, browser, me }) => {
    await me.json("/api/v1/items/notes", { method: "POST", body: { note: "Kerning", tags: ["type"] } })
    await me.json("/api/v1/items/notes", { method: "POST", body: { note: "Groceries" } })
    await app.open("/?q=-tag:type")
    await expect(titles(browser)).toHaveText(["Groceries"])
    await screen.getByRole("button", { name: "Remove -tag type" }).click()
    await expect(titles(browser)).toHaveText(["Groceries", "Kerning"])
    await app.open("/?q=is:untagged")
    await expect(titles(browser)).toHaveText(["Groceries"])
    await app.open("/?q=tag:type")
    await expect(titles(browser)).toHaveText(["Kerning"])
    await screen.getByRole("button", { name: "View", exact: true }).click()
    await screen.getByRole("menuitem", { name: "Save as smart folder" }).click()
    await expect(browser).toHaveURL(/\/folders\//)
    await expect(screen.getByRole("heading", { level: 1 })).toHaveText("tag:type")
    await expect(screen.getByText("Shows tag:type")).toBeVisible()
    await expect(titles(browser)).toHaveText(["Kerning"])

    await me.json("/api/v1/items/notes", { method: "POST", body: { note: "Ligatures", tags: ["type"] } })
    await browser.reload()
    await expect(titles(browser)).toHaveText(["Ligatures", "Kerning"])

    const sidebar = screen.getByRole("navigation", { name: "Library" })
    await sidebar.getByRole("button", { name: "Actions for tag:type" }).click()
    await screen.getByRole("menuitem", { name: "Rename" }).click()
    await screen.getByRole("dialog").getByRole("textbox").fill("Typography")
    await screen.getByRole("dialog").getByRole("textbox").press("Enter")
    await expect(screen.getByRole("heading", { level: 1 })).toHaveText("Typography")

    await sidebar.getByRole("button", { name: "Actions for Typography" }).click()
    await screen.getByRole("menuitem", { name: "Edit search" }).click()
    await screen.getByRole("dialog").getByRole("textbox").fill("Groceries")
    await screen.getByRole("dialog").getByRole("textbox").press("Enter")
    await expect(titles(browser)).toHaveText(["Groceries"])
  })

  test("a right click opens an item's actions, or the selection's", web, async ({ app, screen, browser, me }) => {
    for (const note of ["Keep", "Shelve", "Stash"]) await me.json("/api/v1/items/notes", { method: "POST", body: { note } })
    await app.open("/")
    await expect(titles(browser)).toHaveText(["Stash", "Shelve", "Keep"])

    await rightClick(browser, "Keep")
    await expect(screen.getByRole("menuitem", { name: "Open" })).toBeVisible()
    await screen.getByRole("menuitem", { name: "Archive" }).click()
    await expect(titles(browser)).toHaveText(["Stash", "Shelve"])

    await screen.getByRole("button", { name: "Select Stash" }).click()
    await screen.getByRole("button", { name: "Select Shelve" }).click()
    await rightClick(browser, "Shelve")
    await expect(screen.getByRole("menuitem", { name: "Open" })).toHaveCount(0)
    await screen.getByRole("menuitem", { name: "Trash" }).click()
    await expect(titles(browser)).toHaveCount(0)
  })

  test("links are fetched again from the right-click menu and the bulk bar, and notes are left out", web, async ({ app, screen, browser, me }) => {
    await me.json("/api/v1/items/notes", { method: "POST", body: { title: "Recipe notes", note: "Text" } })
    const link = "http://127.0.0.1:9/masala-dosa"
    await me.json("/api/v1/items/links", { method: "POST", body: { url: link } })
    await app.open("/")
    await expect(titles(browser)).toHaveCount(2)

    await rightClick(browser, "Recipe notes")
    await expect(screen.getByRole("menuitem", { name: "Archive" })).toBeVisible()
    await expect(screen.getByRole("menuitem", { name: "Fetch again" })).toHaveCount(0)
    await browser.keyboard.press("Escape")

    await rightClick(browser, link)
    await screen.getByRole("menuitem", { name: "Fetch again" }).click()
    await expect(browser.locator(".toast").filter({ hasText: `Fetching “${link}” again` })).toBeVisible()

    await screen.getByRole("button", { name: "Select Recipe notes" }).click()
    await expect(screen.getByRole("toolbar", { name: "1 selected" }).getByRole("button", { name: "Fetch again" })).toHaveCount(0)
    await screen.getByRole("button", { name: `Select ${link}` }).click()
    await screen.getByRole("toolbar", { name: "2 selected" }).getByRole("button", { name: "Fetch again" }).click()
    await expect(screen.getByRole("toolbar", { name: /selected/ })).toHaveCount(0)
    await expect.poll(async () =>
      (await me.json("/api/v1/activity")).body.entries.filter((entry: { action: string }) => entry.action === "refetch").length
    ).toBe(2)
  })

  test("folders show counts, take dragged items and folders, and undo puts them back", web, async ({ app, screen, browser, me }) => {
    for (const note of ["Fern", "Moss"]) await me.json("/api/v1/items/notes", { method: "POST", body: { note } })
    for (const name of ["Garden", "Shed"]) await me.json("/api/v1/folders", { method: "POST", body: { name } })
    const parentOf = async (name: string) => {
      const folders: Array<{ id: string; name: string; parentId: string | null }> = (await me.json("/api/v1/folders")).body
      return folders.find((f) => f.id === folders.find((f) => f.name === name)?.parentId)?.name ?? null
    }
    await app.open("/")
    const sidebar = screen.getByRole("navigation", { name: "Library" })
    const folder = (name: string) => sidebar.getByRole("link", { name })
    await expect(titles(browser)).toHaveText(["Moss", "Fern"])
    await expect(browser.locator(".nav-count")).toHaveCount(0)

    await screen.getByRole("button", { name: "Select Moss" }).click()
    await screen.getByRole("button", { name: "Select Fern" }).click()
    await browser.locator(".item h3").first().dragTo(folder("Garden"))
    await expect(browser.locator(".toast").filter({ hasText: "Garden" })).toBeVisible()
    await expect(browser.locator(".nav-count")).toHaveText(["2"])
    await expect(folder("Garden")).toHaveAttribute("aria-describedby", /^count-/)
    await expect(screen.getByRole("toolbar", { name: /selected/ })).toHaveCount(0)
    await focusLibrary(browser)
    await browser.keyboard.press("ControlOrMeta+z")
    await expect(browser.locator(".nav-count")).toHaveCount(0)

    await folder("Shed").dragTo(folder("Garden"))
    await expect(browser.locator(".toast").filter({ hasText: "Moved the folder “Shed” into “Garden”" })).toBeVisible()
    expect(await parentOf("Shed")).toBe("Garden")
    await folder("Shed").dragTo(sidebar.getByRole("heading", { name: "Folders" }))
    await expect(browser.locator(".toast").filter({ hasText: "into the top level" })).toBeVisible()
    expect(await parentOf("Shed")).toBeNull()
  })

  test("⌘A selects what's loaded, then Select all takes every match", web, async ({ app, screen, browser, me }) => {
    for (let n = 1; n <= 65; n++) await me.json("/api/v1/items/notes", { method: "POST", body: { note: `Note ${n}` } })
    await app.open("/")
    await expect(titles(browser).first()).toHaveText("Note 65")
    await focusLibrary(browser)
    await browser.keyboard.press("ControlOrMeta+a")
    await expect(screen.getByRole("toolbar", { name: "60 selected" })).toBeVisible()
    await screen.getByRole("button", { name: "Select all 65" }).click()
    await expect(screen.getByRole("toolbar", { name: "65 selected" })).toBeVisible()
    await expect(screen.getByRole("button", { name: /^Select all/ })).toHaveCount(0)
  })

  test("each view remembers its own order", web, async ({ app, screen, browser, me }) => {
    for (const title of ["banana", "Apple", "cherry"]) await me.json("/api/v1/items/notes", { method: "POST", body: { title, note: title } })
    await app.open("/")
    await expect(titles(browser)).toHaveText(["cherry", "Apple", "banana"])
    await pickView(browser, screen, "Title")
    await expect(titles(browser)).toHaveText(["Apple", "banana", "cherry"])
    await pickView(browser, screen, "Oldest")
    await expect(titles(browser)).toHaveText(["banana", "Apple", "cherry"])
    await app.open("/archive")
    await screen.getByRole("button", { name: "View", exact: true }).click()
    await expect(screen.getByRole("menuitemradio", { name: "Newest" })).toBeChecked()
    await app.open("/")
    await expect(titles(browser)).toHaveText(["banana", "Apple", "cherry"])
  })

  test("trash with #, undo with ⌘Z, then restore and delete from the trash", web, async ({ app, screen, browser, me }) => {
    for (const note of ["Keep", "Lose", "Toss"]) await me.json("/api/v1/items/notes", { method: "POST", body: { note } })
    await app.open("/")
    await expect(titles(browser)).toHaveText(["Toss", "Lose", "Keep"])
    await focusLibrary(browser)
    await browser.keyboard.press("j")
    await browser.keyboard.press("#")
    await expect(titles(browser)).toHaveText(["Lose", "Keep"])
    await browser.keyboard.press("ControlOrMeta+z")
    await expect(titles(browser)).toHaveText(["Toss", "Lose", "Keep"])

    await screen.getByRole("button", { name: "Select Toss" }).click()
    await screen.getByRole("button", { name: "Select Lose" }).click()
    await expect(screen.getByRole("toolbar", { name: "2 selected" })).toBeVisible()
    await screen.getByRole("button", { name: "Trash", exact: true }).click()
    await expect(titles(browser)).toHaveText(["Keep"])

    await screen.getByRole("link", { name: "Trash" }).click()
    await expect(titles(browser)).toHaveText(["Toss", "Lose"])
    await screen.getByRole("button", { name: "Select Toss" }).click()
    await screen.getByRole("button", { name: "Restore" }).click()
    await expect(titles(browser)).toHaveText(["Lose"])
    await screen.getByRole("button", { name: "Select Lose" }).click()
    await screen.getByRole("button", { name: "Delete forever" }).click()
    await expect(screen.getByText("Trash is empty")).toBeVisible()

    await screen.getByRole("link", { name: "Everything" }).first().click()
    await expect(titles(browser)).toHaveText(["Toss", "Keep"])
  })

  test("archive with the bulk bar, and unarchive from the item", web, async ({ app, screen, browser, me }) => {
    for (const note of ["One", "Two", "Three"]) await me.json("/api/v1/items/notes", { method: "POST", body: { note } })
    await app.open("/")
    await expect(titles(browser)).toHaveText(["Three", "Two", "One"])
    await focusLibrary(browser)
    for (const key of ["j", "x", "j", "x"]) await browser.keyboard.press(key)
    await expect(screen.getByRole("toolbar", { name: "2 selected" })).toBeVisible()
    await screen.getByRole("button", { name: "Archive", exact: true }).click()
    await expect(titles(browser)).toHaveText(["One"])

    await screen.getByRole("link", { name: "Archive" }).click()
    await expect(titles(browser)).toHaveText(["Three", "Two"])
    await screen.getByRole("link", { name: "Two" }).click()
    await expect(browser.locator(".item-source")).toContainText("Archived")
    // Hold the change back so we leave the page while it's still running.
    const left = Promise.withResolvers<void>()
    await browser.route({ method: "PATCH", url: "**/api/v1/items/*" }, async (route) => {
      await left.promise
      await route.continue()
    })
    await screen.getByRole("toolbar", { name: "Item actions" }).getByRole("button", { name: "Unarchive" }).click()
    await screen.getByRole("navigation", { name: "Library" }).getByRole("link", { name: "Archive" }).click()
    await expect(browser).toHaveURL(/\/archive$/)
    left.resolve()
    await expect(titles(browser)).toHaveText(["Three"])
  })

  test("queue items to read later with the bulk bar and the item page, then mark them read", web, async ({ app, screen, browser, me }) => {
    for (const note of ["One", "Two", "Three"]) await me.json("/api/v1/items/notes", { method: "POST", body: { note } })
    await app.open("/")
    await expect(titles(browser)).toHaveText(["Three", "Two", "One"])
    await focusLibrary(browser)
    for (const key of ["j", "x", "j", "x"]) await browser.keyboard.press(key)
    await screen.getByRole("toolbar", { name: "2 selected" }).getByRole("button", { name: "Read later" }).click()
    await expect(screen.getByRole("toolbar", { name: "2 selected" })).toBeHidden()
    // The bar hides at once; open an item only once the server has queued both.
    await expect.poll(async () => (await me.json("/api/v1/items?q=is:later")).body.total).toBe(2)

    await screen.getByRole("link", { name: "Two" }).click()
    await screen.getByRole("toolbar", { name: "Item actions" }).getByRole("button", { name: "Mark read" }).click()
    await expect(screen.getByRole("toolbar", { name: "Item actions" }).getByRole("button", { name: "Read later" })).toBeVisible()

    await screen.getByRole("link", { name: "Read later" }).click()
    await expect(browser).toHaveURL(/\/later$/)
    await expect(titles(browser)).toHaveText(["Three"])
    await focusLibrary(browser)
    for (const key of ["j", "x"]) await browser.keyboard.press(key)
    await screen.getByRole("button", { name: "Mark read" }).click()
    await expect(screen.getByRole("heading", { name: "Nothing to read" })).toBeVisible()
  })

  test("an item is renamed, filed, untagged, trashed and restored on its page", web, async ({ app, screen, browser, me }) => {
    const { body: { folder } } = await me.json("/api/v1/folders", { method: "POST", body: { name: "Reading" } })
    const { body } = await me.json("/api/v1/items/notes", { method: "POST", body: { note: "Some words", tags: ["later"] } })
    await app.open(`/items/${body.item.id}`)
    await expect(screen.getByRole("heading", { level: 1 })).toHaveText("Some words")

    await screen.getByRole("button", { name: "More" }).click()
    await screen.getByRole("menuitem", { name: "Rename" }).click()
    await expect(browser.locator("#item-title")).toBeFocused()
    await browser.locator("#item-title").fill("Better title")
    await browser.locator("#item-title").press("Enter")
    await expect(screen.getByRole("heading", { level: 1 })).toHaveText("Better title")

    const actions = screen.getByRole("toolbar", { name: "Item actions" })
    await screen.getByRole("complementary", { name: "Details" }).getByRole("combobox", { name: "Folder" }).click()
    await screen.getByRole("option", { name: "Reading" }).click()
    await expect.poll(async () => (await me.json(`/api/v1/items/${body.item.id}`)).body.folderId).toBe(folder.id)

    await screen.getByRole("button", { name: "Remove the tag later" }).click()
    await expect(browser.locator(".tag-person").filter({ hasText: "later" })).toHaveCount(0)

    await actions.getByRole("button", { name: "More" }).click()
    await screen.getByRole("menuitem", { name: "Move to trash" }).click()
    await expect(screen.getByText(/^In the trash since /)).toBeVisible()
    await actions.getByRole("button", { name: "Restore" }).click()
    await expect(screen.getByText(/^In the trash since /)).toHaveCount(0)

    await app.open("/settings/activity")
    await expect(browser.locator(".activity-day li").first()).toContainText("Better title")
  })

  test("the activity log undoes one change and marks it undone", web, async ({ app, screen, browser, me }) => {
    await app.open("/activity")
    await expect(browser).toHaveURL(/\/settings\/activity$/)
    const changes = browser.locator(".activity-day li")
    const latest = changes.first()
    await expect(latest).toContainText("Signed in from")
    await expect(latest.getByRole("button", { name: /^Undo/ })).toHaveCount(0)
    await me.json("/api/v1/items/notes", { method: "POST", body: { note: "Undo me", reason: "Testing" } })
    await browser.reload()
    await expect(latest).toContainText("Undo me")
    await expect(latest).toContainText("Reason given: “Testing”")
    await latest.getByRole("button", { name: /^Undo/ }).click()
    await expect(latest).toContainText("undone")
    await expect(changes).toHaveCount(2)
    await latest.getByRole("button", { name: /^Redo/ }).click()
    await expect(latest.getByRole("button", { name: /^Undo/ })).toBeVisible()
    await latest.getByRole("button", { name: /^Undo/ }).click()
    await screen.getByRole("button", { name: "Agents" }).click()
    await expect(screen.getByRole("heading", { name: "Nothing yet" })).toBeVisible()
    await screen.getByRole("link", { name: "Back to library" }).click()
    await expect(screen.getByRole("heading", { name: "Nothing saved yet" })).toBeVisible()
  })

  signedIn("pasting a link anywhere saves it", web, async ({ app, browser }) => {
    await app.open("/")
    await focusLibrary(browser)
    await browser.evaluate(() => {
      const data = new DataTransfer()
      data.setData("text/plain", "http://127.0.0.1:9/pasted-page")
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }))
      return null
    })
    await expect(browser.locator(".item")).toHaveCount(1)
    await expect(browser.locator(".toast").filter({ hasText: "Saved" })).toBeVisible()
  })

  signedIn("the palette goes places, switches the theme and saves links", web, async ({ app, screen, browser }) => {
    await app.open("/")
    await palette(browser, screen, "dark theme")
    await screen.getByRole("option", { name: "Dark theme" }).click()
    await expect.poll(() => browser.evaluate(() => document.documentElement.dataset.theme ?? null)).toBe("dark")

    await palette(browser, screen, "settings")
    await screen.getByRole("option", { name: "Go to Settings" }).click()
    await expect(browser).toHaveURL(/\/settings$/)
    await expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked()

    await palette(browser, screen, "http://127.0.0.1:9/from-palette")
    await screen.getByRole("option", { name: "Save http://127.0.0.1:9/from-palette" }).click()
    await expect(browser.locator(".toast").filter({ hasText: "Saved" })).toBeVisible()

    await palette(browser, screen, "http://127.0.0.1:9/from-palette/?utm_source=feed")
    await expect(screen.getByRole("option", { name: "Save again" })).toBeVisible()
    await screen.getByRole("option", { name: /^Already saved:/ }).click()
    await expect(browser).toHaveURL(/\/items\//)
  })

  signedIn("an item lists others about the same thing", web, async ({ app, screen, browser, me }) => {
    const save = (title: string, tags: Array<string>) =>
      me.json<{ item: { id: string } }>("/api/v1/items/notes", { method: "POST", body: { title, note: title, tags } })
    const { body: { item } } = await save("Coracle rides", ["trips", "rivers"])
    await save("Hogenakkal falls", ["trips", "rivers"])
    await save("Packing list", ["trips"])
    await save("Tax forms", ["money"])
    await app.open(`/items/${item.id}`)
    await expect(screen.getByRole("region", { name: "Related" })).toBeVisible()
    await expect(browser.locator(".related-title")).toHaveText(["Hogenakkal falls", "Packing list"])
    await screen.getByRole("region", { name: "Related" }).getByRole("link", { name: /^Hogenakkal falls/ }).click()
    await expect(screen.getByRole("heading", { level: 1 })).toHaveText("Hogenakkal falls")
    await expect(browser.locator(".related-title").first()).toHaveText("Coracle rides")
  })

  signedIn("a page that doesn't exist says so and leads home", web, async ({ app, screen, browser }) => {
    await app.open("/nowhere")
    await expect(screen.getByRole("heading", { name: "Page not found" })).toBeVisible()
    await screen.getByRole("link", { name: "Back to your library" }).click()
    await expect(browser).toHaveURL(/\/$/)
    await app.open("/items/missing")
    await expect(screen.getByText("This item isn't in your library")).toBeVisible()
    await app.open("/consent")
    await expect(screen.getByRole("alert")).toHaveText("This page needs a sign-in request from an agent.")
  })
})
