import { type PageName, pageFile } from "../sample/pages.ts"
import { theAgent } from "../sample/library.ts"
import { version } from "../../../package.json"
import { isForAccounts } from "../../worker/src/Visit.ts"
import { startAccounts } from "./Accounts.ts"
import { openLibrary, type Saved } from "./Library.ts"
import { strings } from "./strings.ts"
import { makeWeb } from "./Web.ts"

const refusals: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/api\/v1\/items\/(?:files|[^/]+\/cover)$/, strings.noFiles],
  [/^\/api\/v1\/me\/shares$/, strings.noSharing],
  [/^\/api\/v1\/me\/webhooks$/, strings.noSending]
]
const refuse = (message: string) => Response.json({ _tag: "BadRequest", message }, { status: 400 })

/** The pictures in the library are files of this site, at the server's addresses for them. */
const isForServer = (path: string) => /^\/(?:api(?!\/v1\/files\/)|mcp|opds|health)(?:\/|$)/.test(path)

/** A tab's line to the server for live updates. The demo's never drops. */
class Line extends EventTarget {
  static readonly OPEN = 1
  static readonly lines = new Set<Line>()
  readyState = 1
  constructor() {
    super()
    Line.lines.add(this)
    queueMicrotask(() => this.dispatchEvent(new Event("open")))
  }
  send() {}
  close() {
    Line.lines.delete(this)
  }
}

/** Puts the whole server in this page: from here on, what the app asks for on this site is answered by code in the browser. */
export const startServer = async (saved: Saved) => {
  const realFetch = window.fetch.bind(window)
  const web = makeWeb(async (name: PageName) => (await realFetch(pageFile(name))).text())
  const accounts = startAccounts(version)

  /** As on the server, what comes with a token is an agent's doing. */
  const answer = async (request: Request) => {
    const path = new URL(request.url).pathname
    if (path === "/api/auth/sign-out") {
      location.assign("/")
      return new Promise<Response>(() => undefined)
    }
    if (path.startsWith("/api/auth/")) return refuse(strings.noAccount)
    if (isForAccounts(path)) return accounts(request)
    const refusal = request.method === "GET" ? undefined : refusals.find(([refused]) => refused.test(path))
    return refusal === undefined ? library.handle(request, request.headers.has("authorization") ? theAgent : undefined) : refuse(refusal[1])
  }

  window.fetch = async (input, init) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    if (url.protocol === "data:" || url.protocol === "blob:") return realFetch(request)
    if (url.origin !== location.origin) return web(url)
    if (isForServer(url.pathname)) return answer(request)
    // The app asks for the front page to see if there's a newer version. In the demo, a reload does that.
    return url.pathname === "/" ? new Response("") : realFetch(request)
  }
  Object.assign(window, { WebSocket: Line })

  const library = await openLibrary({
    saved,
    ringTabs: (message) => {
      for (const line of Line.lines) line.dispatchEvent(new MessageEvent("message", { data: message }))
    }
  })

  // Links go past `fetch`: exports download from here, and the API's reference is a page of the docs.
  addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null
    const url = link === null ? undefined : new URL(link.href)
    if (url === undefined || url.origin !== location.origin || !isForServer(url.pathname)) return
    event.preventDefault()
    if (url.pathname === "/api/v1/docs") return location.assign("/api")
    void answer(new Request(url)).then(async (response) => {
      const file = Object.assign(document.createElement("a"), {
        href: URL.createObjectURL(await response.blob()),
        download: /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? ""
      })
      file.click()
      setTimeout(() => URL.revokeObjectURL(file.href), 60_000)
    })
  })
}
