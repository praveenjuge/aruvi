/**
 * Aruvi's service worker: keeps the app and Read later readable offline.
 *
 * The page and API reads always go to the network first, so nothing is ever
 * shown stale while the server answers. Their last answers are kept, and used
 * only when the network fails. The bundle's files have hashed names and never
 * change, so they're kept as they're first loaded. When the app asks, Read
 * later and each item in it are fetched ahead, so they open offline even if
 * they were never opened here. Saved answers belong to one person: they're
 * dropped when someone else signs in or the person signs out.
 *
 * This runs outside the page, with no DOM and no Effect runtime, so it's
 * plain and small, and talks to the page only by `postMessage`.
 */

interface ExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void
}
interface FetchEvent extends ExtendableEvent {
  readonly request: Request
  respondWith(response: Promise<Response> | Response): void
}
interface ExtendableMessageEvent extends ExtendableEvent {
  readonly data: unknown
}
interface WorkerScope {
  readonly location: Location
  skipWaiting(): Promise<void>
  readonly clients: { claim(): Promise<void> }
  addEventListener(type: "install" | "activate", listener: (event: ExtendableEvent) => void): void
  addEventListener(type: "fetch", listener: (event: FetchEvent) => void): void
  addEventListener(type: "message", listener: (event: ExtendableMessageEvent) => void): void
}

const scope = globalThis as unknown as WorkerScope

export {}

const SHELL = "aruvi-shell-1"
const API = "aruvi-api-1"
/** Saved API answers kept at most; the oldest go first. */
const API_ENTRIES = 400
/** Read later items fetched ahead, newest first. */
const KEEP_LATER = 60
const LATER_KEY = "/offline/read-later"
const USER_KEY = "/offline/user"

/** API reads worth keeping for offline: the library, one item, folders, tags, settings and the session. */
const keepable = /^\/api\/v1\/(items(\/[^/]+)?|folders|tags|highlights|session|me\/settings)$/

const origin = scope.location.origin

scope.addEventListener("install", (event) => {
  event.waitUntil(scope.skipWaiting())
})

scope.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name !== SHELL && name !== API) await caches.delete(name)
    }
    await scope.clients.claim()
  })())
})

const trim = async (cache: Cache) => {
  const keys = await cache.keys()
  for (const key of keys.slice(0, Math.max(0, keys.length - API_ENTRIES))) await cache.delete(key)
}

const assetsIn = (html: string): ReadonlyArray<string> => html.match(/\/assets\/[\w.-]+/g) ?? []

/** Keeps the page, and after an update lets go of the files only the old version used. */
const keepPage = async (response: Response) => {
  const shell = await caches.open(SHELL)
  const before = assetsIn(await (await shell.match("/"))?.text() ?? "")
  const now = assetsIn(await response.clone().text())
  await shell.put("/", response)
  if (now.join() === before.join()) return
  for (const request of await shell.keys()) {
    const { pathname } = new URL(request.url)
    if (pathname.startsWith("/assets/") && !now.includes(pathname)) await shell.delete(request)
  }
}

/** The page is always asked for first; offline, the last copy opens the app. */
const page = async (request: Request) => {
  try {
    const response = await fetch(request)
    if (response.ok) await keepPage(response.clone())
    return response
  } catch (error) {
    const saved = await caches.match("/", { cacheName: SHELL })
    if (saved !== undefined) return saved
    throw error
  }
}

const asset = async (request: Request) => {
  const saved = await caches.match(request, { cacheName: SHELL })
  if (saved !== undefined) return saved
  const response = await fetch(request)
  if (response.ok) await (await caches.open(SHELL)).put(request, response.clone())
  return response
}

const isReadLater = (url: URL) =>
  url.pathname === "/api/v1/items" && (url.searchParams.get("q") ?? "").trim().startsWith("is:later") &&
  (url.searchParams.get("offset") ?? "0") === "0"

const api = async (request: Request, url: URL) => {
  try {
    const response = await fetch(request)
    if (response.status === 401) await caches.delete(API)
    else if (response.ok) {
      const cache = await caches.open(API)
      await cache.put(request, response.clone())
      await trim(cache)
    }
    return response
  } catch (error) {
    const cache = await caches.open(API)
    const saved = await cache.match(request, { ignoreVary: true }) ??
      (isReadLater(url) ? await cache.match(LATER_KEY) : undefined)
    if (saved !== undefined) return saved
    throw error
  }
}

scope.addEventListener("fetch", (event) => {
  const request = event.request
  if (request.method !== "GET") return
  const url = new URL(request.url)
  if (url.origin !== origin) return
  // Shared pages and sign-in flows are the server's own pages, not the app.
  if (/^\/(s|api\/auth|oauth2?|\.well-known)\//.test(url.pathname)) return
  if (request.mode === "navigate") {
    // The API reference and saved files are pages too, but never the one that opens the app.
    if (!/^\/(api|opds)\b/.test(url.pathname)) event.respondWith(page(request))
    return
  }
  if (url.pathname.startsWith("/assets/")) return event.respondWith(asset(request))
  if (keepable.test(url.pathname)) return event.respondWith(api(request, url))
})

/**
 * Fetches Read later and each item in it, so they open offline. Answers kept
 * for someone else are dropped first.
 */
const keepReadLater = async () => {
  const session = await fetch(`${origin}/api/v1/session`, { credentials: "same-origin" })
  const user = session.ok ? ((await session.json()) as { user: { id: string } | null }).user : null
  if (user === null) return caches.delete(API)
  const cache = await caches.open(API)
  const owner = await cache.match(USER_KEY)
  if (owner !== undefined && (await owner.text()) !== user.id) {
    await caches.delete(API)
    return keepReadLater()
  }
  await cache.put(USER_KEY, new Response(user.id))
  const list = await fetch(`${origin}/api/v1/items?q=is%3Alater&state=active&limit=${KEEP_LATER}`, { credentials: "same-origin" })
  if (!list.ok) return
  await cache.put(LATER_KEY, list.clone())
  const { items } = (await list.json()) as { items: ReadonlyArray<{ id: string; updatedAt: number }> }
  for (const { id, updatedAt } of items) {
    // An item kept since it last changed isn't fetched again.
    const kept = await cache.match(`${origin}/api/v1/items/${id}`, { ignoreVary: true })
    if (kept !== undefined && ((await kept.json()) as { updatedAt?: number }).updatedAt === updatedAt) continue
    const detail = await fetch(`${origin}/api/v1/items/${encodeURIComponent(id)}`, { credentials: "same-origin" })
    if (detail.ok) await cache.put(`${origin}/api/v1/items/${id}`, detail)
  }
  await trim(cache)
}

let keeping: Promise<unknown> | undefined

scope.addEventListener("message", (event) => {
  const type = (event.data as { type?: unknown } | null)?.type
  if (type === "keep-read-later") {
    keeping ??= keepReadLater().catch(() => undefined).finally(() => keeping = undefined)
    event.waitUntil(keeping)
  } else if (type === "signed-out") {
    event.waitUntil(caches.delete(API))
  }
})
