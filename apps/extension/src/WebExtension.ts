import { Context, Effect, Layer, Queue, Schema, Stream } from "effect"
import type { BookmarkNode } from "./Bookmarks.ts"

/**
 * The few WebExtension APIs Aruvi uses, typed by hand. Chromium and Firefox
 * both offer them on `chrome` with promises under Manifest V3, so one
 * build of the code runs in both.
 */
interface Event<F extends (...args: never) => unknown> {
  addListener(listener: F): void
  removeListener(listener: F): void
}

export interface Tab {
  readonly id?: number
  readonly windowId?: number
  readonly url?: string
  readonly title?: string
}

interface StorageChange {
  readonly newValue?: unknown
}

interface ContextMenuInfo {
  readonly menuItemId: string | number
  readonly pageUrl?: string
  readonly linkUrl?: string
  readonly linkText?: string
  readonly srcUrl?: string
  readonly selectionText?: string
}

interface Chrome {
  readonly runtime: {
    getURL(path: string): string
    sendMessage(message: unknown): Promise<unknown>
    readonly onMessage: Event<(message: unknown, sender: unknown, respond: (answer: unknown) => void) => boolean | undefined>
    readonly onInstalled: Event<() => void>
    readonly onStartup: Event<() => void>
    getPlatformInfo(): Promise<unknown>
  }
  readonly storage: {
    readonly local: {
      get(key: string): Promise<Record<string, unknown>>
      set(items: Record<string, unknown>): Promise<void>
      remove(key: string): Promise<void>
    }
    readonly onChanged: Event<(changes: Record<string, StorageChange>, area: string) => void>
  }
  readonly tabs: {
    query(query: { active: boolean; lastFocusedWindow: boolean }): Promise<Array<Tab>>
    create(options: { url: string; active?: boolean; openerTabId?: number }): Promise<Tab>
    get(tabId: number): Promise<Tab>
    update(tabId: number, options: { active: boolean }): Promise<Tab>
    remove(tabId: number): Promise<void>
    readonly onRemoved: Event<(tabId: number) => void>
  }
  readonly windows: {
    update(windowId: number, options: { focused: boolean }): Promise<unknown>
  }
  readonly action: {
    setBadgeText(details: { text: string; tabId?: number }): Promise<void>
    setBadgeBackgroundColor(details: { color: string; tabId?: number }): Promise<void>
    setTitle(details: { title: string; tabId?: number }): Promise<void>
    openPopup?(): Promise<void>
  }
  readonly permissions: {
    request(permissions: { permissions: ReadonlyArray<string> }): Promise<boolean>
  }
  readonly bookmarks?: {
    getTree(): Promise<Array<BookmarkNode>>
  }
  readonly scripting: {
    executeScript(injection: { target: { tabId: number }; func: () => unknown }): Promise<Array<{ result?: unknown }>>
  }
  readonly contextMenus: {
    create(properties: { id: string; title: string; contexts: ReadonlyArray<string> }): void
    removeAll(): Promise<void>
    readonly onClicked: Event<(info: ContextMenuInfo, tab?: Tab) => void>
  }
}

declare const chrome: Chrome

export type { ContextMenuInfo }

export class BrowserError extends Schema.TaggedError<BrowserError>()("BrowserError", {
  cause: Schema.Defect()
}) {}

const call = <A>(f: () => Promise<A>) => Effect.tryPromise({ try: f, catch: (cause) => new BrowserError({ cause }) })

/** The most page HTML sent with a save, as the server takes it. */
const maxPageHtml = 5_000_000

/** Which family of browser runs the extension: it picks the OAuth client and a few labels. */
export type BrowserFamily = "chromium" | "firefox"

/** The browser's extension APIs as Effects and Streams. */
export class WebExtension extends Context.Service<WebExtension, {
  readonly family: BrowserFamily
  readonly storage: {
    readonly get: (key: string) => Effect.Effect<unknown, BrowserError>
    readonly set: (key: string, value: unknown) => Effect.Effect<void, BrowserError>
    readonly remove: (key: string) => Effect.Effect<void, BrowserError>
    /** Each new value of a key, as other parts of the extension write it. */
    readonly changes: (key: string) => Stream.Stream<unknown>
  }
  readonly tabs: {
    readonly active: Effect.Effect<Tab | undefined, BrowserError>
    readonly get: (tabId: number) => Effect.Effect<Tab | undefined>
    readonly open: (url: string, openerTabId?: number) => Effect.Effect<Tab, BrowserError>
    readonly focus: (tab: Tab) => Effect.Effect<void>
    readonly close: (tabId: number) => Effect.Effect<void>
    readonly removed: Stream.Stream<number>
  }
  /**
   * The HTML of the page in a tab, as the person sees it, or `undefined` when
   * the browser won't share it or it's over 5 MB. Needs a click on the
   * extension first, which grants the tab for a moment.
   */
  readonly pageHtml: (tabId: number | undefined) => Effect.Effect<string | undefined>
  /**
   * The browser's bookmarks, after the person allows it, or `undefined` when
   * they don't. Asking needs a click, so call it straight from one.
   */
  readonly bookmarks: Effect.Effect<ReadonlyArray<BookmarkNode> | undefined, BrowserError>
  readonly badge: (tabId: number | undefined, badge: { readonly text: string; readonly color: string; readonly title: string }) => Effect.Effect<void>
  readonly openPopup: Effect.Effect<boolean>
  /** Sends a message to the background, and succeeds with its answer. */
  readonly send: (message: unknown) => Effect.Effect<unknown, BrowserError>
  /** Keeps an event page or service worker awake while it waits on the network. */
  readonly keepAwake: Effect.Effect<void>
  readonly chrome: Chrome
}>()("aruvi/extension/WebExtension") {
  static readonly layer = Layer.sync(WebExtension, () =>
    WebExtension.of({
      family: chrome.runtime.getURL("").startsWith("moz-extension:") ? "firefox" : "chromium",
      storage: {
        get: (key) => call(() => chrome.storage.local.get(key)).pipe(Effect.map((items) => items[key])),
        set: (key, value) => call(() => chrome.storage.local.set({ [key]: value })),
        remove: (key) => call(() => chrome.storage.local.remove(key)),
        changes: (key) =>
          Stream.callback<unknown>((queue) =>
            Effect.acquireRelease(
              Effect.sync(() => {
                const listener = (changes: Record<string, StorageChange>, area: string) => {
                  const change = changes[key]
                  if (area === "local" && change !== undefined) Queue.offerUnsafe(queue, change.newValue)
                }
                chrome.storage.onChanged.addListener(listener)
                return listener
              }),
              (listener) => Effect.sync(() => chrome.storage.onChanged.removeListener(listener))
            )
          )
      },
      tabs: {
        active: call(() => chrome.tabs.query({ active: true, lastFocusedWindow: true })).pipe(Effect.map((tabs) => tabs[0])),
        get: (tabId) => call(() => chrome.tabs.get(tabId)).pipe(Effect.orElseSucceed(() => undefined)),
        open: (url, openerTabId) =>
          call(() => chrome.tabs.create(openerTabId === undefined ? { url } : { url, openerTabId })),
        focus: (tab) =>
          Effect.gen(function*() {
            if (tab.id !== undefined) yield* call(() => chrome.tabs.update(tab.id!, { active: true }))
            if (tab.windowId !== undefined) yield* call(() => chrome.windows.update(tab.windowId!, { focused: true }))
          }).pipe(Effect.ignore),
        close: (tabId) => call(() => chrome.tabs.remove(tabId)).pipe(Effect.ignore),
        removed: Stream.callback<number>((queue) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              const listener = (tabId: number) => Queue.offerUnsafe(queue, tabId)
              chrome.tabs.onRemoved.addListener(listener)
              return listener
            }),
            (listener) => Effect.sync(() => chrome.tabs.onRemoved.removeListener(listener))
          ))
      },
      pageHtml: (tabId) =>
        tabId === undefined ? Effect.undefined : call(() =>
          chrome.scripting.executeScript({ target: { tabId }, func: () => document.documentElement.outerHTML })
        ).pipe(
          Effect.map((results) => {
            const html = results[0]?.result
            return typeof html === "string" && html.length <= maxPageHtml ? html : undefined
          }),
          Effect.timeoutOrElse({ duration: "3 seconds", orElse: () => Effect.undefined }),
          Effect.orElseSucceed(() => undefined)
        ),
      bookmarks: call(() => chrome.permissions.request({ permissions: ["bookmarks"] })).pipe(
        Effect.flatMap((allowed) =>
          // The API shows up once the permission is granted.
          allowed && chrome.bookmarks !== undefined ? call(() => chrome.bookmarks!.getTree()) : Effect.undefined
        )
      ),
      badge: (tabId, { text, color, title }) => {
        const scope = tabId === undefined ? {} : { tabId }
        return Effect.all([
          call(() => chrome.action.setBadgeText({ text, ...scope })),
          call(() => chrome.action.setBadgeBackgroundColor({ color, ...scope })),
          call(() => chrome.action.setTitle({ title, ...scope }))
        ], { discard: true }).pipe(Effect.ignore)
      },
      openPopup: chrome.action.openPopup === undefined
        ? Effect.succeed(false)
        : call(() => chrome.action.openPopup!()).pipe(Effect.as(true), Effect.orElseSucceed(() => false)),
      send: (message) => call(() => chrome.runtime.sendMessage(message)),
      keepAwake: call(() => chrome.runtime.getPlatformInfo()).pipe(Effect.ignore),
      chrome
    })
  )
}
