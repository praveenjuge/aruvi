import type { BackgroundReply, BackgroundRequest } from "./background.ts"
import { clearBadge } from "./badge.ts"
import { activeTab, isFirefox, isWebPage, pageHtml } from "./browser.ts"
import { type Connected, disconnect, getConnection, onConnectionChange, parseAddress } from "./connection.ts"
import { importBookmarks, type Item, type ItemChanges, listFolders, listTags, savePage, type SavedPage, undo, updateItem } from "./library.ts"
import { strings as t } from "./strings.ts"

type Child = Node | string | false | null | undefined

/** Makes an element. `on…` properties are its listeners, and text never becomes HTML. */
const h = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Readonly<Record<string, unknown>>, ...children: ReadonlyArray<Child>): HTMLElementTagNameMap[K] => {
  const element = document.createElement(tag)
  Object.assign(element, props)
  element.append(...children.filter((child) => child !== false && child !== null && child !== undefined))
  return element
}

/** Icons from Vadivam. */
const icons = {
  check: "M21 6c-5.097 2.22-9.297 6.137-11.907 11.108L8.625 18l-.485-.862A9.35 9.35 0 0 0 3 12.858",
  open: "M9 6c-2.049 0-3.073 0-3.89.308a4.8 4.8 0 0 0-2.802 2.801C2 9.927 2 10.951 2 13v1.32c0 2.688 0 4.032.523 5.06a4.8 4.8 0 0 0 2.098 2.097C5.648 22 6.99 22 9.68 22H11c2.049 0 3.073 0 3.89-.308a4.8 4.8 0 0 0 2.802-2.801C18 18.073 18 17.049 18 15M8 16 20.707 3.293M21 12.366a12.8 12.8 0 0 1-.678-6.924l.385-2.15-2.15.387A12.8 12.8 0 0 1 11.635 3",
  remove: "m18.5 5.5-13 13m13 0-13-13",
  undo: "M8.695 3A13.14 13.14 0 0 1 3 8.625a13.14 13.14 0 0 1 5.695 5.625M3 8.625h11.96c8.054 0 8.054 12.375 0 12.375H8.4"
}

const icon = (name: keyof typeof icons) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path")
  path.setAttribute("d", icons[name])
  svg.setAttribute("viewBox", "0 0 24 24")
  svg.setAttribute("aria-hidden", "true")
  svg.setAttribute("class", "icon")
  svg.append(path)
  return svg
}

const button = (className: string, onclick: () => unknown, ...children: ReadonlyArray<Child>) =>
  h("button", { type: "button", className: `button ${className}`, onclick }, ...children)

const field = (label: string, id: string, ...children: ReadonlyArray<Child>) =>
  h("div", { className: "field" }, h("label", { htmlFor: id }, label), ...children)

const header = (title: string, done = false, action: Child = null) =>
  h("header", { className: "popup-header" }, h("img", { src: "logo.svg", alt: "" }), h("h1", {}, done && icon("check"), title), action)

/** Whether a sign-in in the background should change what's showing. */
let connecting = false

const show = (...children: ReadonlyArray<Child>) => {
  connecting = false
  document.body.replaceChildren(h("main", { className: "popup" }, ...children))
}

const messageOf = (error: unknown) => error instanceof Error ? error.message : t.errors.unknown

const askBackground = (request: BackgroundRequest) => chrome.runtime.sendMessage(request) as Promise<BackgroundReply>

const footer = ({ email, url }: Connected) => {
  const host = new URL(url).host
  return h(
    "footer",
    { className: "popup-footer" },
    h("span", { title: t.account.signedInAs(email, host) }, email || host),
    button("quiet small", importAll, t.imports.button),
    button("quiet small", () => disconnect().then(start), t.account.disconnect)
  )
}

const showConnect = (address: string, notice = "") => {
  const error = h("p", { className: "field-error", role: "alert" }, notice)
  const input = h("input", { className: "input", id: "address", type: "text", inputMode: "url", spellcheck: false, placeholder: t.connect.placeholder, value: address })
  const submit = h("button", { type: "submit", className: "button primary block" }, t.connect.button)
  const connect = async (event: Event) => {
    event.preventDefault()
    const url = parseAddress(input.value)
    error.textContent = url === undefined ? t.errors.badAddress : ""
    if (url === undefined) return
    submit.disabled = true
    const tab = await activeTab()
    const returnTab = tab?.id !== undefined && isWebPage(tab.url)
      ? { id: tab.id, windowId: tab.windowId ?? null, url: tab.url, title: tab.title ?? "" }
      : null
    // Chromium closes the popup as the tab to approve in opens. Firefox keeps it, showing the code to check.
    const failure = await askBackground({ type: "connect", url, returnTab }).catch(messageOf)
    if (failure === null) return start()
    error.textContent = failure
    submit.disabled = false
  }
  show(
    header(t.connect.title),
    h("p", { className: "muted" }, t.connect.hint),
    h("form", { className: "popup-fields", onsubmit: connect }, field(t.connect.address, "address", input, error), submit)
  )
  connecting = true
  input.focus()
}

const showWaiting = (code: string) => {
  show(
    header(t.connect.waitingTitle),
    h("p", { className: "popup-code" }, code),
    h("p", { className: "muted" }, t.connect.waiting),
    button("small", () => askBackground({ type: "cancel" }).then(start), t.connect.cancel)
  )
  connecting = true
}

/** Shows what went wrong, or the way back in when Aruvi signed the extension out. */
const showFailure = async (error: unknown) => {
  const connection = await getConnection()
  if (connection._tag !== "Connected") return start()
  show(
    header(t.errors.title),
    h("p", { className: "notice error", role: "alert" }, messageOf(error)),
    button("small", start, t.errors.retry),
    footer(connection)
  )
}

const undoButton = (activityId: string | null, then: () => unknown) =>
  activityId !== null && button("quiet small", () => undo(activityId).then(then, showFailure), icon("undo"), t.saved.undo)

const importAll = async () => {
  // Browsers only take this question straight from a click, so nothing may wait before it.
  const allowed = await chrome.permissions.request({
    permissions: ["bookmarks"],
    ...(isFirefox() ? { data_collection: ["bookmarksInfo"] } : {})
  }).catch(() => false)
  const connection = await getConnection()
  if (connection._tag !== "Connected") return start()
  try {
    if (!allowed || chrome.bookmarks === undefined) throw new Error(t.imports.denied)
    show(header(t.imports.importing))
    const { activityId, summary } = await importBookmarks(await chrome.bookmarks.getTree())
    show(
      header(t.imports.title, true, undoButton(activityId, () => show(header(t.imports.undone), footer(connection)))),
      h("p", { className: "muted", role: "status" }, summary),
      footer(connection)
    )
  } catch (error) {
    await showFailure(error)
  }
}

const showSaved = (connection: Connected, { change, item: savedItem, merged }: SavedPage) => {
  let item: Item = savedItem
  const problem = h("p", { className: "field-error", role: "alert" })
  const update = async (changes: ItemChanges) => {
    problem.textContent = ""
    try {
      item = await updateItem(item.id, changes)
      drawTags()
      return true
    } catch (error) {
      if ((await getConnection())._tag !== "Connected") await start()
      problem.textContent = messageOf(error)
      return false
    }
  }

  const folder = h("select", { className: "input", id: "folder", onchange: () => update({ folderId: folder.value || null }) }, new Option(t.saved.noFolder, ""))
  void listFolders().then((folders) => {
    folder.append(...folders.map(({ id, path }) => new Option(path, id)))
    folder.value = item.folderId ?? ""
  }, () => undefined)

  const tags = h("ul", { className: "popup-tags" })
  const drawTags = () =>
    tags.replaceChildren(...item.tags.map(({ addedBy, name }) =>
      h(
        "li",
        { className: `tag ${addedBy}` },
        name,
        h("button", { type: "button", className: "tag-remove", ariaLabel: t.saved.removeTag(name), onclick: () => update({ removeTags: [name] }) }, icon("remove"))
      )))
  drawTags()
  const suggestions = h("datalist", { id: "suggestions" })
  void listTags().then((names) => suggestions.append(...names.map((name) => new Option(name))), () => undefined)
  const newTag = h("input", { className: "input", id: "tag", type: "text", placeholder: t.saved.addTag, autocomplete: "off", spellcheck: false })
  newTag.setAttribute("list", "suggestions")
  const addTags = async () => {
    const addTags = newTag.value.split(",").map((name) => name.trim().toLowerCase()).filter((name) => name !== "")
    if (addTags.length > 0 && await update({ addTags })) newTag.value = ""
  }
  newTag.oninput = () => newTag.value.endsWith(",") && addTags()
  const addTagsNow = (event: Event) => {
    event.preventDefault()
    void addTags()
  }

  const note = h("textarea", { className: "input popup-note", id: "note", rows: 3, placeholder: t.saved.notePlaceholder, value: item.note })
  const saveNote = button("primary small", async () => {
    const text = note.value
    if (await update({ note: text })) {
      noteSaved.textContent = t.saved.noteSaved
      saveNote.hidden = note.value === text
    }
  }, t.saved.saveNote)
  saveNote.hidden = true
  const noteSaved = h("p", { className: "field-hint", role: "status" })
  note.oninput = () => {
    noteSaved.textContent = ""
    saveNote.hidden = note.value === item.note
  }

  const page = h(
    "div",
    { className: "popup-page" },
    h("p", { className: "popup-page-title" }, item.title || item.url),
    h("p", { className: "muted" }, item.siteName ?? new URL(item.url!).host)
  )
  const undone = () =>
    show(
      header(merged ? t.saved.undoneAgain : t.saved.undone, false, button("small", start, t.saved.saveAgain)),
      page,
      footer(connection)
    )
  show(
    header(merged ? t.saved.savedAgain : t.saved.saved, true, undoButton(change.activityId, undone)),
    page,
    h(
      "div",
      { className: "popup-fields" },
      field(t.saved.folder, "folder", folder),
      field(t.saved.tags, "tag", tags, h("form", { onsubmit: addTagsNow }, newTag, suggestions)),
      field(t.saved.note, "note", note, saveNote, noteSaved),
      problem
    ),
    h("a", { className: "popup-open", href: `${connection.url}/items/${encodeURIComponent(item.id)}`, target: "_blank", rel: "noopener" }, t.saved.open, icon("open")),
    footer(connection)
  )
}

/** Saves the page in the tab, or shows what's in the way. */
const start = async (): Promise<void> => {
  const connection = await getConnection()
  if (connection._tag === "Disconnected") return showConnect(connection.lastUrl ?? "", connection.notice)
  if (connection._tag === "Connecting") return showWaiting(connection.userCode)
  const tab = await activeTab()
  if (!isWebPage(tab?.url)) {
    return show(header(t.cantSave.title), h("p", { className: "muted" }, t.cantSave.hint), footer(connection))
  }
  show(header(t.saved.saving), footer(connection))
  try {
    const saved = await savePage({ url: tab.url, title: tab.title, html: await pageHtml(tab.id) })
    showSaved(connection, saved)
    await clearBadge(tab.id)
  } catch (error) {
    await showFailure(error)
  }
}

onConnectionChange(async () => {
  if (connecting && (await getConnection())._tag !== "Connecting") await start()
})

void start()
