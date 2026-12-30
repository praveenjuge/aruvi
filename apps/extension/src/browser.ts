/** The few WebExtension APIs Aruvi uses. Chromium and Firefox both offer them on `chrome`, with promises. */
interface Event<F extends (...args: never) => unknown> {
  addListener(listener: F): void
}

export interface Tab {
  readonly id?: number
  readonly windowId?: number
  readonly url?: string
  readonly title?: string
}

export interface MenuClick {
  readonly menuItemId: string | number
  readonly pageUrl?: string
  readonly linkUrl?: string
  readonly srcUrl?: string
  readonly selectionText?: string
}

export interface BookmarkNode {
  readonly title: string
  readonly url?: string
  readonly dateAdded?: number
  readonly children?: ReadonlyArray<BookmarkNode>
}

interface Chrome {
  readonly runtime: {
    getURL(path: string): string
    sendMessage(message: unknown): Promise<unknown>
    getPlatformInfo(): Promise<unknown>
    readonly onMessage: Event<(message: unknown, sender: unknown, respond: (answer: unknown) => void) => boolean>
    readonly onInstalled: Event<() => void>
  }
  readonly storage: {
    readonly local: {
      get(key: string): Promise<Record<string, unknown>>
      set(items: Record<string, unknown>): Promise<void>
    }
    readonly onChanged: Event<(changes: Record<string, unknown>, area: string) => void>
  }
  readonly tabs: {
    query(query: { active: boolean; lastFocusedWindow: boolean }): Promise<Array<Tab>>
    create(options: { url: string; openerTabId?: number }): Promise<Tab>
    update(tabId: number, options: { active: boolean }): Promise<unknown>
    remove(tabId: number): Promise<void>
    readonly onRemoved: Event<(tabId: number) => void>
  }
  readonly windows: { update(windowId: number, options: { focused: boolean }): Promise<unknown> }
  readonly action: {
    setBadgeText(details: { text: string; tabId?: number }): Promise<void>
    setBadgeBackgroundColor(details: { color: string; tabId?: number }): Promise<void>
    setTitle(details: { title: string; tabId?: number }): Promise<void>
    openPopup?(): Promise<void>
  }
  readonly permissions: {
    request(wanted: { permissions: ReadonlyArray<string>; data_collection?: ReadonlyArray<string> }): Promise<boolean>
  }
  /** There once the person allows it. */
  readonly bookmarks?: { getTree(): Promise<Array<BookmarkNode>> }
  readonly scripting: {
    executeScript(injection: { target: { tabId: number }; func: () => unknown }): Promise<Array<{ result?: unknown }>>
  }
  readonly contextMenus: {
    create(item: { id: string; title: string; contexts: ReadonlyArray<string> }): void
    removeAll(): Promise<void>
    readonly onClicked: Event<(click: MenuClick, tab?: Tab) => void>
  }
}

declare global {
  const chrome: Chrome
}

export const isFirefox = () => chrome.runtime.getURL("").startsWith("moz-extension:")

export const activeTab = async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]

export const isWebPage = (url: string | undefined): url is string => url !== undefined && /^https?:\/\//i.test(url)

const maxPageHtml = 5_000_000

/**
 * The page in a tab as the person sees it, or `undefined` when the browser
 * won't share it, it takes too long or it's over what Aruvi accepts.
 */
export const pageHtml = async (tabId: number | undefined): Promise<string | undefined> => {
  if (tabId === undefined) return undefined
  const read = chrome.scripting.executeScript({ target: { tabId }, func: () => document.documentElement.outerHTML })
    .then(([page]) => page?.result, () => undefined)
  const html = await Promise.race([read, new Promise((resolve) => setTimeout(resolve, 3000))])
  return typeof html === "string" && html.length <= maxPageHtml ? html : undefined
}
