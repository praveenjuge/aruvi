import type { BackgroundReply, BackgroundRequest } from "./background.ts"
import { clearBadge } from "./badge.ts"
import { activeTab, isWebPage, pageHtml } from "./browser.ts"
import { type Connected, disconnect, getConnection, onConnectionChange, parseAddress } from "./connection.ts"
import { type Item, type ItemChanges, listFolders, listTags, savePage, type SavedPage, undo, updateItem } from "./library.ts"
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
  chevron: "M19 8.5a18 18 0 0 0-7 7 18 18 0 0 0-7-7",
  more: "M5 12a1 1 0 1 1-2 0 1 1 0 0 1 2 0m8 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0m8 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0",
  folder: "M2 5.25v13.5C2 19.976 3.012 21 4.222 21h15.556C20.988 21 22 19.976 22 18.75V8.25C22 7.024 20.988 6 19.778 6h-8.155c-2.405-.001-3.152-2.999-5.462-3H4.222C3.012 3 2 4.024 2 5.25",
  note: "M3.344 15.404a10.97 10.97 0 0 1 5.278 5.25 2.88 2.88 0 0 1-2.038.846H2.5v-4.058c0-.764.304-1.497.844-2.038l11.45-11.462c.553-.554.829-.83 1.111-1.006a2.89 2.89 0 0 1 3.05 0c.281.176.558.452 1.111 1.006.552.552.828.828 1.003 1.11a2.89 2.89 0 0 1-.001 3.048c-.175.282-.452.558-1.005 1.11L8.622 20.655M19.15 10.122a10.98 10.98 0 0 0-5.267-5.268",
  open: "M5.5 18.5 17.208 6.792M8.137 6.5a12.8 12.8 0 0 0 6.921.678l2.15-.386-.386 2.15a12.8 12.8 0 0 0 .678 6.921",
  remove: "m18.5 5.5-13 13m13 0-13-13",
  tag: "m3.928 17.915 9.3.077c.93.008 1.395.012 1.84-.078a4.4 4.4 0 0 0 1.133-.396c.404-.208.765-.5 1.488-1.087l3.571-2.895c.986-.8.987-2.245.002-3.046l-3.596-2.923c-.714-.58-1.071-.871-1.47-1.078a4.4 4.4 0 0 0-1.12-.398C14.635 6 14.175 6 13.255 6H4.03c-1.074-.01-1.952.878-1.962 1.983L2 15.896c-.01 1.105.854 2.009 1.928 2.018M6 14v-4"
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

const siteOf = (url: string) => URL.parse(url)?.host ?? url

/** Who's signed in and the way out, behind the button at the end of the header. */
const accountMenu = ({ email, url }: Connected) => {
  const host = siteOf(url)
  const menu = h(
    "div",
    { className: "menu popup-menu", id: "account", popover: "auto" },
    h("p", { title: t.account.signedInAs(email, host) }, email || host),
    h("button", { type: "button", className: "menu-item", onclick: () => disconnect().then(start) }, t.account.disconnect)
  )
  const toggle = h("button", { type: "button", className: "icon-button", ariaLabel: t.account.menu, popoverTargetElement: menu }, icon("more"))
  return [toggle, menu]
}

/** One line of what can be changed about the saved page: an icon and its control. */
const row = (name: keyof typeof icons, ...children: ReadonlyArray<Child>) => h("div", { className: "popup-row" }, icon(name), ...children)

/** The page itself, which opens in Aruvi once it's there. */
const pageLine = (title: string, site: string, href?: string) => {
  const lines = h("div", {}, h("p", { className: "popup-page-title" }, title), h("p", { className: "muted" }, site))
  return href === undefined
    ? h("div", { className: "popup-page" }, lines)
    : h("a", { className: "popup-page", href, title: t.saved.open, target: "_blank", rel: "noopener" }, lines, icon("open"))
}

const header = (title: string, { action, connection, done = false }: { action?: Child; connection?: Connected; done?: boolean } = {}) =>
  h(
    "header",
    { className: "popup-header" },
    connection === undefined && h("img", { src: "logo.svg", alt: "" }),
    h("h1", {}, done && icon("check"), title),
    action,
    ...(connection === undefined ? [] : accountMenu(connection))
  )

/** Whether a sign-in in the background should change what's showing. */
let connecting = false

const show = (...children: ReadonlyArray<Child>) => {
  connecting = false
  document.body.replaceChildren(h("main", { className: "popup" }, ...children))
}

const messageOf = (error: unknown) => error instanceof Error ? error.message : t.errors.unknown

const askBackground = (request: BackgroundRequest) => chrome.runtime.sendMessage(request) as Promise<BackgroundReply>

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
    header(t.errors.title, { connection }),
    h("p", { className: "notice error", role: "alert" }, messageOf(error)),
    button("small", start, t.errors.retry)
  )
}

const undoButton = (activityId: string | null, before: () => Promise<unknown>, then: () => unknown) =>
  activityId !== null && button("quiet small", () => before().then(() => undo(activityId)).then(then, showFailure), t.saved.undo)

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

  const folder = h(
    "select",
    { id: "folder", ariaLabel: t.saved.folder, onchange: () => update({ folderId: folder.value || null }) },
    new Option(t.saved.noFolder, "")
  )
  void listFolders().then((folders) => {
    folder.append(...folders.map(({ id, path }) => new Option(path, id)))
    folder.value = item.folderId ?? ""
  }, () => undefined)

  const tags = h("ul", {})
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
  const newTag = h("input", { id: "tag", type: "text", ariaLabel: t.saved.tags, placeholder: t.saved.addTag, autocomplete: "off", spellcheck: false })
  newTag.setAttribute("list", "suggestions")
  const addTags = async () => {
    const addTags = newTag.value.split(",").map((name) => name.trim().toLowerCase()).filter((name) => name !== "")
    if (addTags.length > 0 && await update({ addTags })) newTag.value = ""
  }
  newTag.oninput = () => newTag.value.endsWith(",") && addTags()
  newTag.onkeydown = ({ key, repeat }) => {
    const last = item.tags.at(-1)
    if (key === "Backspace" && !repeat && newTag.value === "" && last !== undefined) void update({ removeTags: [last.name] })
  }
  const addTagsNow = (event: Event) => {
    event.preventDefault()
    void addTags()
  }

  const note = h("textarea", { id: "note", rows: 1, ariaLabel: t.saved.note, placeholder: t.saved.addNote, value: item.note })
  const noteSaved = h("p", { className: "field-hint", role: "status" })
  const fitNote = () => {
    note.style.height = "auto"
    note.style.height = `${note.scrollHeight}px`
  }
  let noteSaving: Promise<unknown> = Promise.resolve()
  const saveNote = async () => {
    const text = note.value
    // The background saves it, so closing the popup loses nothing.
    const failure = await askBackground({ type: "note", id: item.id, note: text }).catch(messageOf)
    if (note.value !== text) return
    if (failure !== null && (await getConnection())._tag !== "Connected") return start()
    problem.textContent = failure ?? ""
    noteSaved.textContent = failure === null ? t.saved.noteSaved : ""
  }
  note.oninput = () => {
    noteSaved.textContent = ""
    fitNote()
    noteSaving = saveNote()
  }

  const title = item.title || item.url!
  const site = item.siteName ?? siteOf(item.url!)
  const undone = () =>
    show(
      header(merged ? t.saved.undoneAgain : t.saved.undone, { action: button("small", start, t.saved.saveAgain), connection }),
      pageLine(title, site)
    )
  show(
    header(merged ? t.saved.savedAgain : t.saved.saved, { action: undoButton(change.activityId, () => noteSaving, undone), connection, done: true }),
    pageLine(title, site, `${connection.url}/items/${encodeURIComponent(item.id)}`),
    h(
      "div",
      { className: "popup-rows" },
      row("folder", folder, icon("chevron")),
      row("tag", h("div", { className: "popup-tags" }, tags, h("form", { onsubmit: addTagsNow }, newTag, suggestions))),
      row("note", note, noteSaved)
    ),
    problem
  )
  fitNote()
  newTag.focus()
}

/** Saves the page in the tab, or shows what's in the way. */
const start = async (): Promise<void> => {
  const connection = await getConnection()
  if (connection._tag === "Disconnected") return showConnect(connection.lastUrl ?? "", connection.notice)
  if (connection._tag === "Connecting") return showWaiting(connection.userCode)
  const tab = await activeTab()
  if (!isWebPage(tab?.url)) {
    return show(header(t.cantSave.title, { connection }), h("p", { className: "muted" }, t.cantSave.hint))
  }
  show(header(t.saved.saving, { connection }), pageLine(tab.title || tab.url, siteOf(tab.url)))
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
