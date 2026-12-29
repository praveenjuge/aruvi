import { isLoopback } from "@aruvi/api/urls"
import type { AiBinding } from "@aruvi/core/ai/WorkersAi"
import { DurableObject } from "cloudflare:workers"
import type { Site, startLibrary } from "./Library.ts"
import { TAB_OWNER, Tabs } from "./Tabs.ts"

export { Tabs }

export interface Env {
  readonly ARUVI: DurableObjectNamespace<Aruvi>
  readonly TABS: DurableObjectNamespace<Tabs>
  readonly ASSETS: Fetcher
  readonly FILES: R2Bucket
  readonly AI: AiBinding
  /** A secret the owner sets while deploying. */
  readonly SETUP_PASSWORD?: string
  /** Written by `tooling/scripts/deploy.ts`: the repository, its branch, and whether updates are on. */
  readonly ARUVI_SOURCE?: string
  /** `on` in tests and development, whose pages are served on the same machine. */
  readonly ARUVI_REACH_PRIVATE_NETWORKS?: string
}

/** A Worker with a wildcard route could be asked for at any number of addresses. Only the latest few stay loaded. */
const MAX_SITES = 8

/**
 * The library: one Durable Object with its own SQLite, which every request
 * for this Aruvi goes to. It loads its code on the first one, because
 * Cloudflare gives a Worker only a second to start.
 */
export class Aruvi extends DurableObject<Env> {
  #library: ReturnType<typeof startLibrary> | undefined
  readonly #sites = new Map<string, Site>()

  async #open() {
    this.#library ??= import("./Library.ts").then(({ startLibrary }) => 
      startLibrary({
        storage: this.ctx.storage,
        files: this.env.FILES,
        ai: this.env.AI,
        setupPassword: this.env.SETUP_PASSWORD?.trim() ?? "",
        source: this.env.ARUVI_SOURCE,
        reachPrivateNetworks: this.env.ARUVI_REACH_PRIVATE_NETWORKS === "on",
        restart: () => this.ctx.waitUntil(new Promise((resolve) => setTimeout(resolve, 500)).then(() => this.ctx.abort("Going back in time."))),
        ringTabs: (rings) => this.env.TABS.getByName("tabs").ring(rings)
      }))
    const library = await this.#library.catch((error: unknown) => {
      // The next request tries again, rather than finding the same failure.
      this.#library = undefined
      throw error
    })
    library.newTurn()
    return library
  }

  /** The app at the address a request came to. Each address gets its own sign-in, on the same library. */
  #site(library: Awaited<ReturnType<typeof startLibrary>>, origin: string) {
    const site = this.#sites.get(origin) ?? library.siteAt(origin)
    // Reinserted, so the map is ordered from the longest unused to the latest.
    this.#sites.delete(origin)
    this.#sites.set(origin, site)
    for (const [oldest, unused] of this.#sites) {
      if (this.#sites.size <= MAX_SITES) break
      this.#sites.delete(oldest)
      this.ctx.waitUntil(unused.dispose())
    }
    return site
  }

  override async fetch(request: Request) {
    const library = await this.#open()
    const site = this.#site(library, new URL(request.url).origin)
    const response = await site.handler(request)
    if (request.method !== "GET" && request.method !== "HEAD") this.ctx.waitUntil(library.finishLater())
    return response
  }

  /** Cloudflare calls this when the library asked to be woken: for queued jobs, a reminder, feeds and so on. */
  override async alarm() {
    try {
      await (await this.#open()).work()
    } catch (error) {
      // Cloudflare gives up on an alarm that keeps failing, so a broken one sets the next itself.
      console.error("A shift of background work broke.", error)
      await this.ctx.storage.setAlarm(Date.now() + 5 * 60_000)
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.protocol === "http:" && !isLoopback(url.hostname)) {
      url.protocol = "https:"
      return Response.redirect(url.href, 308)
    }
    if (url.pathname === "/") return env.ASSETS.fetch(request)
    const headers = new Headers(request.headers)
    // Only Cloudflare knows who is really asking, so whatever a client claims is replaced.
    // On this machine there's nobody else, and tests use it to be many people.
    if (!isLoopback(url.hostname)) headers.set("x-forwarded-for", request.headers.get("cf-connecting-ip") ?? "unknown")
    const library = env.ARUVI.getByName("library")
    if (url.pathname === "/api/v1/events" && headers.get("upgrade") === "websocket") {
      headers.delete("upgrade")
      const answer = await library.fetch(new Request(request, { headers }))
      const owner = answer.headers.get(TAB_OWNER)
      if (owner === null) return answer
      const connection = new Request(request)
      connection.headers.set(TAB_OWNER, owner)
      return env.TABS.getByName("tabs").fetch(connection)
    }
    return library.fetch(new Request(request, { headers }))
  }
} satisfies ExportedHandler<Env>
