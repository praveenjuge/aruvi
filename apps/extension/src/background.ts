import { clearBadge, showFailedBadge, showSavedBadge } from "./badge.ts"
import { type MenuClick, pageHtml, type Tab } from "./browser.ts"
import { type Connecting, exchangeCode, getConnection, requestCode, type ReturnTab, setConnection, signIn } from "./connection.ts"
import { savePage, saveSelection, updateItem } from "./library.ts"
import { strings } from "./strings.ts"

/*
 * The right-click menu, and the sign-in, which has to outlive the popup while
 * the person approves the extension in a tab. A browser may start this script
 * just to deliver one event, so every listener is added right away.
 */

export type BackgroundRequest =
  | { readonly type: "connect"; readonly url: string; readonly returnTab: ReturnTab | null }
  | { readonly type: "cancel" }
  | { readonly type: "note"; readonly id: string; readonly note: string }

/** What went wrong, or `null`. */
export type BackgroundReply = string | null

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const messageOf = (error: unknown) => error instanceof Error ? error.message : strings.errors.unknown

/** Runs a save and shows on the button how it went. */
const saveWithBadge = async (tabId: number | undefined, save: () => Promise<unknown>) => {
  try {
    await save()
  } catch (error) {
    await showFailedBadge(tabId, strings.badge.failed(messageOf(error)))
    return
  }
  await showSavedBadge(tabId)
  await sleep(3000)
  await clearBadge(tabId)
}

const saveFromMenu = async (click: MenuClick, tab: Tab | undefined) => {
  if ((await getConnection())._tag !== "Connected") {
    try {
      await chrome.action.openPopup!()
    } catch {
      await showFailedBadge(tab?.id, strings.badge.connect)
    }
    return
  }
  const url = click.pageUrl ?? tab?.url ?? ""
  await saveWithBadge(tab?.id, async () => {
    switch (click.menuItemId) {
      case "link":
        return savePage({ url: click.linkUrl ?? "" })
      case "image":
        return savePage({ url: click.srcUrl ?? "" })
      case "selection":
        return saveSelection(click.selectionText ?? "", { url, title: tab?.title })
      default:
        return savePage(tab?.url === url ? { url, title: tab.title, html: await pageHtml(tab.id) } : { url })
    }
  })
}

const isWaitingFor = async ({ deviceCode }: Connecting) => {
  const connection = await getConnection()
  return connection._tag === "Connecting" && connection.deviceCode === deviceCode
}

/** Asks Aruvi whether the person approved, until they answer, cancel or the code runs out. */
const waitForApproval = async (pending: Connecting): Promise<void> => {
  const { approveTabId, returnTab, url } = pending
  const stop = (notice: string) => setConnection({ _tag: "Disconnected", lastUrl: url, notice })
  let interval = pending.interval
  while (true) {
    await sleep(interval * 1000)
    if (!(await isWaitingFor(pending))) return
    if (Date.now() > pending.expiresAt) return stop(strings.errors.expired)
    // A call to the browser keeps it from stopping this script while it waits.
    await chrome.runtime.getPlatformInfo()
    const tokens = await exchangeCode(pending).catch(() => undefined)
    if (tokens === undefined) continue
    if ("error" in tokens) {
      if (tokens.error === "authorization_pending") continue
      if (tokens.error !== "slow_down") return stop(tokens.error === "access_denied" ? strings.errors.denied : strings.errors.expired)
      interval += 5
      continue
    }
    const connected = await signIn(url, tokens).catch(messageOf)
    // The person may have cancelled while the answer was on its way.
    if (!(await isWaitingFor(pending))) return
    if (typeof connected === "string") return stop(connected)
    await setConnection(connected)
    if (approveTabId !== null) await chrome.tabs.remove(approveTabId).catch(() => undefined)
    if (returnTab === null) return
    await chrome.tabs.update(returnTab.id, { active: true }).catch(() => undefined)
    if (returnTab.windowId !== null) await chrome.windows.update(returnTab.windowId, { focused: true }).catch(() => undefined)
    return saveWithBadge(returnTab.id, () => savePage(returnTab))
  }
}

const connect = async (url: string, returnTab: ReturnTab | null) => {
  const code = await requestCode(url)
  const pending: Connecting = {
    _tag: "Connecting",
    url,
    userCode: code.user_code,
    deviceCode: code.device_code,
    interval: code.interval ?? 5,
    expiresAt: Date.now() + code.expires_in * 1000,
    approveTabId: null,
    returnTab
  }
  await setConnection(pending)
  const tab = await chrome.tabs.create({
    url: code.verification_uri_complete ?? code.verification_uri,
    ...(returnTab === null ? {} : { openerTabId: returnTab.id })
  })
  const opened = { ...pending, approveTabId: tab.id ?? null }
  await setConnection(opened)
  void waitForApproval(opened)
}

const cancel = async () => {
  const connection = await getConnection()
  if (connection._tag !== "Connecting") return
  await setConnection({ _tag: "Disconnected", lastUrl: connection.url })
  if (connection.approveTabId !== null) await chrome.tabs.remove(connection.approveTabId).catch(() => undefined)
}

/** Notes still being typed, by item. */
const typing = new Map<string, string>()

/** Saves a note once the person pauses, even if the popup has closed by then. */
const saveNote = async (id: string, note: string) => {
  typing.set(id, note)
  await sleep(600)
  if (typing.get(id) !== note) return
  typing.delete(id)
  await updateItem(id, { note })
}

const answer = (request: BackgroundRequest): Promise<void> => {
  switch (request.type) {
    case "connect":
      return connect(request.url, request.returnTab)
    case "note":
      return saveNote(request.id, request.note)
    case "cancel":
      return cancel()
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.contextMenus.removeAll()
  for (const context of ["page", "link", "image", "selection"] as const) {
    chrome.contextMenus.create({ id: context, title: strings.menu[context], contexts: [context] })
  }
})

chrome.contextMenus.onClicked.addListener(saveFromMenu)

chrome.runtime.onMessage.addListener((message, _sender, respond: (reply: BackgroundReply) => void) => {
  answer(message as BackgroundRequest).then(() => respond(null), (error: unknown) => respond(messageOf(error)))
  // Keeps the channel open for the reply, which comes later.
  return true
})

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const connection = await getConnection()
  if (connection._tag === "Connecting" && connection.approveTabId === tabId) await cancel()
})

// A sign-in that was waiting when the browser stopped this script picks up where it was.
void getConnection().then((connection) => connection._tag === "Connecting" ? waitForApproval(connection) : undefined)
