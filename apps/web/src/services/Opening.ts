import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { Reactivity } from "effect/reactivity"
import { Keys } from "./ApiClient.ts"

/** The cache the service worker keeps the latest answers in. */
const KEPT = "aruvi-api-1"
/** The items asked for by the page that was opened last, so opening it again asks for the same. */
const LAST = "aruvi-opened"
/** Time for the parts that changed to be shown. */
const SETTLES_IN = 2_000

const SESSION = "/api/v1/session"
const ITEMS = "/api/v1/items"
const keyOf: Record<string, string> = {
  [SESSION]: Keys.session,
  "/api/v1/me/settings": Keys.settings,
  "/api/v1/folders": Keys.folders,
  "/api/v1/tags": Keys.tags,
  [ITEMS]: Keys.items
}

interface Opened {
  readonly settings: unknown
  readonly folders: unknown
  readonly tags: unknown
  readonly items: unknown
}

const answerWith = (text: string) => new Response(text, { headers: { "content-type": "application/json" } })
const sameJson = (a: string, b: string) => a === b || JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b))

export const forgetOpening = () => {
  try {
    localStorage.removeItem(LAST)
  } catch {
    // Storage is off, so there's nothing to forget.
  }
}

/**
 * Makes the app's first screen quick. One request brings all of it, sent before
 * the app itself has loaded. Until it's answered, the first time each part is
 * asked for it's shown as it was last time, and then again if it has changed.
 * Everything after that goes to the server as usual.
 */
// oxlint-disable-next-line effecttsgo/lazy-effect -- it asks the moment it is called, before there is a runtime
export const openQuickly = () => {
  const here = `${location.pathname}${location.search}`
  const realFetch = window.fetch.bind(window)
  const lastItems = () => {
    try {
      const last = JSON.parse(localStorage.getItem(LAST) ?? "null") as { at: string; items: string } | null
      if (last?.at === here) return last.items
    } catch {
      // Storage is off, or it holds something else.
    }
    return location.pathname === "/" && location.search === "" ? "?q=&state=active&offset=0&limit=60" : undefined
  }
  const items = lastItems()
  let open = true
  let isSettled = false
  let changed: (key: string) => void = () => {}
  const asked = new Set<string>()
  /** What each part said when it was shown from last time. */
  const shown = new Map<string, string>()
  /** What each part says now, and the ones among them still to be shown. */
  const answers = new Map<string, string>()
  const fresh = new Set<string>()
  const showAgain = (path: string) => changed(keyOf[path.split("?", 1)[0]!]!)

  const get = (path: string) => realFetch(path, { credentials: "same-origin" })
  const session = get(SESSION).then(async (response) => response.ok ? await response.text() : undefined).catch(() => undefined)
  const library = get(`/api/v1/me/open${items ?? "?limit=1"}`).then(async (response) => {
    if (!response.ok) return undefined
    const opened = await response.json() as Opened
    return new Map([
      ["/api/v1/me/settings", opened.settings],
      ["/api/v1/folders", opened.folders],
      ["/api/v1/tags", opened.tags],
      ...(items === undefined || opened.items === null ? [] : [[`${ITEMS}${items}`, opened.items] as const])
    ].map(([path, part]) => [path as string, JSON.stringify(part)]))
  }).catch(() => undefined)

  const arrived = (path: string, text: string) => {
    answers.set(path, text)
    const before = shown.get(path)
    if (before === undefined || sameJson(before, text)) return
    fresh.add(path)
    showAgain(path)
  }
  void (async () => {
    const [who, parts] = await Promise.all([session, library])
    if (who === undefined) return
    const isSignedIn = (JSON.parse(who) as { user: unknown }).user !== null
    if (!isSignedIn) {
      await caches.delete(KEPT)
      forgetOpening()
    }
    arrived(SESSION, who)
    if (!open || !isSignedIn || parts === undefined) return
    const cache = await caches.open(KEPT)
    for (const [path, text] of parts) {
      if (!open) return
      await cache.put(path, answerWith(text))
      if (open) arrived(path, text)
    }
    isSettled = true
    // Another order or folder than last time, so what's shown from last time still has to be checked.
    for (const path of shown.keys()) if (path !== SESSION && !parts.has(path)) showAgain(path)
    setTimeout(() => open = false, SETTLES_IN)
  })().catch(() => {})

  const first = async (path: string): Promise<Response | undefined> => {
    const known = answers.get(path)
    if (known !== undefined) return answerWith(known)
    if (isSettled) return undefined
    const kept = await caches.match(path, { cacheName: KEPT, ignoreVary: true }).catch(() => undefined)
    if (kept !== undefined) {
      const text = await kept.text()
      if (isSettled || answers.has(path)) return first(path)
      shown.set(path, text)
      return answerWith(text)
    }
    const text = path === SESSION ? await session : (await library)?.get(path)
    return text === undefined ? undefined : answerWith(text)
  }

  const quickFetch: typeof window.fetch = async (input, init) => {
    if (!open) return realFetch(input, init)
    const url = URL.parse(input instanceof Request ? input.url : input, location.href)
    if (url === null) return realFetch(input, init)
    const method = init?.method ?? (input instanceof Request ? input.method : "GET")
    if (method !== "GET") {
      // What's on its way is from before this change.
      open = false
      return realFetch(input, init).finally(() => [...shown.keys()].filter((path) => !answers.has(path)).forEach(showAgain))
    }
    const path = `${url.pathname}${url.search}`
    if (!(url.pathname in keyOf)) return realFetch(input, init)
    if (fresh.delete(path)) return answerWith(answers.get(path)!)
    if (asked.has(url.pathname)) return realFetch(input, init)
    asked.add(url.pathname)
    if (url.pathname === ITEMS) {
      try {
        localStorage.setItem(LAST, JSON.stringify({ at: here, items: url.search }))
      } catch {
        // Then the next opening takes one more request.
      }
    }
    return await first(path) ?? realFetch(input, init)
  }

  return Layer.mergeAll(
    Layer.succeed(FetchHttpClient.Fetch, quickFetch),
    Layer.effectDiscard(Effect.map(Reactivity.Reactivity, (reactivity) => {
      changed = (key) => reactivity.invalidateUnsafe([key])
    }))
  )
}
