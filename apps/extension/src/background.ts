import { Clock, Duration, Effect, Fiber, Layer, Option, Queue, Redacted, Ref, Schema, Stream } from "effect"
import { HttpLive } from "./Http.ts"
import { Aruvi, type PageToSave } from "./Aruvi.ts"
import { Connection, type Connecting, ConnectionError, isOAuthError, type ReturnTab } from "./Connection.ts"
import { BackgroundReply, BackgroundRequest } from "./Messages.ts"
import { savePage, saveSelection } from "./Saves.ts"
import { strings } from "./strings.ts"
import { type ContextMenuInfo, type Tab, WebExtension } from "./WebExtension.ts"

/**
 * The background: the right-click menu, and the device sign-in, which has to
 * outlive the popup while the person approves the extension in a tab.
 *
 * A browser may start this script just to deliver one event, so every
 * listener is added at once, before any Effect runs, and its events wait in
 * a queue until the program below reads them.
 */
type BackgroundEvent =
  | { readonly _tag: "Installed" }
  | { readonly _tag: "Started" }
  | { readonly _tag: "Menu"; readonly info: ContextMenuInfo; readonly tab: Tab | undefined }
  | { readonly _tag: "Message"; readonly message: unknown; readonly respond: (answer: BackgroundReply) => void }

const events = Effect.runSync(Queue.unbounded<BackgroundEvent>())
const browser = Effect.runSync(Effect.provide(Effect.service(WebExtension), WebExtension.layer))
const offer = (event: BackgroundEvent) => Queue.offerUnsafe(events, event)

browser.chrome.runtime.onInstalled.addListener(() => offer({ _tag: "Installed" }))
browser.chrome.runtime.onStartup.addListener(() => offer({ _tag: "Started" }))
browser.chrome.contextMenus.onClicked.addListener((info, tab) => offer({ _tag: "Menu", info, tab }))
browser.chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  offer({ _tag: "Message", message, respond })
  // Keeps the channel open for the answer, which comes later.
  return true
})

const menus = [
  { id: "page", title: strings.menu.page, contexts: ["page"] },
  { id: "link", title: strings.menu.link, contexts: ["link"] },
  { id: "image", title: strings.menu.image, contexts: ["image"] },
  { id: "selection", title: strings.menu.selection, contexts: ["selection"] }
] as const

const green = "#2b7a3b"
const red = "#c42b1c"

/** A check on the button for a moment after a save, or a `!` that says what went wrong. */
const showResult = Effect.fnUntraced(function*(tabId: number | undefined, error: ConnectionError | undefined) {
  const browser = yield* WebExtension
  if (error === undefined) {
    yield* browser.badge(tabId, { text: "✓", color: green, title: strings.badge.saved })
    yield* Effect.sleep(Duration.seconds(3))
    yield* browser.badge(tabId, { text: "", color: green, title: strings.appName })
  } else {
    yield* browser.badge(tabId, { text: "!", color: red, title: strings.badge.failed(error.message) })
  }
})

const toPage = (tab: Tab | ReturnTab | undefined, url: string | undefined): PageToSave | undefined =>
  url === undefined ? undefined : { url, title: tab?.url === url ? tab.title : undefined }

/** Saves what the person right-clicked. Without a sign-in, it opens the popup to connect. */
const saveFromMenu = Effect.fnUntraced(function*(info: ContextMenuInfo, tab: Tab | undefined) {
  const browser = yield* WebExtension
  const connection = yield* Connection
  if ((yield* connection.state)._tag !== "Connected") {
    if (!(yield* browser.openPopup)) {
      yield* browser.badge(tab?.id, { text: "!", color: red, title: strings.badge.connect })
    }
    return
  }
  const pageUrl = info.pageUrl ?? tab?.url
  const save = info.menuItemId === "selection" && info.selectionText !== undefined && pageUrl !== undefined
    ? saveSelection(info.selectionText, { url: pageUrl, title: tab?.title })
    : savePage(
      info.menuItemId === "link" && info.linkUrl !== undefined
        // The link's text is rarely a good title; Aruvi reads the page's own.
        ? { url: info.linkUrl }
        : info.menuItemId === "image" && info.srcUrl !== undefined
        ? { url: info.srcUrl }
        : toPage(tab, pageUrl) ?? { url: "" }
    )
  const result = yield* Effect.result(save)
  yield* showResult(tab?.id, result._tag === "Failure" ? result.failure : undefined)
})

/**
 * Asks Aruvi every few seconds whether the person approved, for as long as
 * this sign-in is the one waiting. Approved, it closes the approve tab and
 * saves the page they were on.
 */
const poll = Effect.fnUntraced(function*(pending: Connecting) {
  const browser = yield* WebExtension
  const connection = yield* Connection
  const interval = yield* Ref.make(pending.interval)
  const stillWaiting = Effect.map(connection.state, (state) =>
    state._tag === "Connecting" && state.userCode === pending.userCode)
  const stop = (notice: string) => connection.set({ _tag: "Disconnected", lastUrl: pending.url, notice })

  while (yield* stillWaiting) {
    yield* Effect.sleep(Duration.seconds(yield* Ref.get(interval)))
    if (!(yield* stillWaiting)) return
    if ((yield* Clock.currentTimeMillis) > pending.expiresAt) return yield* stop(strings.errors.expired)
    yield* browser.keepAwake
    const reply = yield* connection.exchange(pending.url, pending.deviceCode).pipe(Effect.option)
    if (Option.isNone(reply)) continue
    const answer = reply.value
    if (isOAuthError(answer)) {
      if (answer.error === "authorization_pending") continue
      if (answer.error === "slow_down") {
        yield* Ref.update(interval, (seconds) => seconds + 5)
        continue
      }
      return yield* stop(answer.error === "access_denied" ? strings.errors.denied : strings.errors.expired)
    }
    const done = yield* connection.complete(pending.url, answer).pipe(Effect.result)
    if (done._tag === "Failure") return yield* stop(done.failure.message)
    if (pending.approveTabId !== null) yield* browser.tabs.close(pending.approveTabId)
    const back = pending.returnTab
    if (back !== null) {
      yield* browser.tabs.focus({ id: back.id, ...(back.windowId === null ? {} : { windowId: back.windowId }) })
      const saved = yield* Effect.result(savePage({ url: back.url, title: back.title }))
      yield* showResult(back.id, saved._tag === "Failure" ? saved.failure : undefined)
    }
    return
  }
})

const program = Effect.gen(function*() {
  const browser = yield* WebExtension
  const connection = yield* Connection
  const polling = yield* Ref.make<Fiber.Fiber<void> | undefined>(undefined)

  const startPolling = (pending: Connecting) =>
    Effect.gen(function*() {
      const previous = yield* Ref.get(polling)
      if (previous !== undefined) yield* Fiber.interrupt(previous)
      yield* Ref.set(polling, yield* Effect.forkDetach(poll(pending)))
    })

  const connect = Effect.fnUntraced(function*(url: string, returnTab: ReturnTab | null) {
    const code = yield* connection.requestCode(url)
    const now = yield* Clock.currentTimeMillis
    const pending: Connecting = {
      _tag: "Connecting",
      url,
      userCode: code.user_code,
      deviceCode: Redacted.make(code.device_code),
      interval: code.interval ?? 5,
      expiresAt: now + code.expires_in * 1000,
      approveTabId: null,
      returnTab
    }
    yield* connection.set(pending)
    const tab = yield* browser.tabs.open(code.verification_uri_complete ?? code.verification_uri, returnTab?.id).pipe(Effect.option)
    const opened = { ...pending, approveTabId: Option.match(tab, { onNone: () => null, onSome: (tab) => tab.id ?? null }) }
    yield* connection.set(opened)
    yield* startPolling(opened)
  })

  const answer = (message: unknown) =>
    Schema.decodeUnknownEffect(BackgroundRequest)(message).pipe(
      Effect.flatMap((request) =>
        request._tag === "Connect"
          ? connect(request.url, request.returnTab)
          : Effect.flatMap(connection.state, (state) =>
            state._tag === "Connecting"
              ? connection.set({ _tag: "Disconnected", lastUrl: state.url }).pipe(
                Effect.andThen(state.approveTabId === null ? Effect.void : browser.tabs.close(state.approveTabId))
              )
              : Effect.void)
      ),
      Effect.as<BackgroundReply>({ error: null }),
      Effect.catch((error) => Effect.succeed<BackgroundReply>({ error: error instanceof ConnectionError ? error.message : strings.errors.unknown }))
    )

  const handle = (event: BackgroundEvent) => {
    switch (event._tag) {
      case "Installed":
        return Effect.tryPromise(() => browser.chrome.contextMenus.removeAll()).pipe(
          Effect.andThen(Effect.sync(() => menus.forEach((menu) => browser.chrome.contextMenus.create(menu)))),
          Effect.ignore
        )
      case "Started":
        return Effect.void
      case "Menu":
        return saveFromMenu(event.info, event.tab)
      case "Message":
        return Effect.flatMap(answer(event.message), (reply) => Effect.sync(() => event.respond(reply)))
    }
  }

  // A sign-in that was waiting when the browser stopped this script picks up where it was.
  const state = yield* connection.state
  if (state._tag === "Connecting") yield* startPolling(state)

  // Closing the approve tab before choosing Connect cancels the sign-in.
  yield* browser.tabs.removed.pipe(
    Stream.runForEach((tabId) =>
      Effect.flatMap(connection.state, (state) =>
        state._tag === "Connecting" && state.approveTabId === tabId
          ? connection.set({ _tag: "Disconnected", lastUrl: state.url })
          : Effect.void)
    ),
    Effect.forkChild
  )

  yield* Stream.fromQueue(events).pipe(
    Stream.runForEach((event) => Effect.forkChild(handle(event).pipe(Effect.catchCause(Effect.logError)))),
  )
})

const Live = Layer.mergeAll(Aruvi.layer).pipe(
  Layer.provideMerge(Connection.layer),
  Layer.provideMerge(Layer.succeed(WebExtension, browser)),
  Layer.provide(HttpLive)
)

program.pipe(Effect.provide(Live), Effect.runFork)
