import { isLoopback } from "@aruvi/api/urls"
import { DurableObject } from "cloudflare:workers"
import type { Site, startLibrary } from "./Library.ts"

export interface Env {
  readonly ARUVI: DurableObjectNamespace<Aruvi>
  readonly ASSETS: Fetcher
  readonly FILES: R2Bucket
  /** A secret the owner sets while deploying. */
  readonly SETUP_PASSWORD?: string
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

  /** The app at the address a request came to. Each address gets its own sign-in, on the same library. */
  async #site(origin: string) {
    this.#library ??= import("./Library.ts").then(({ startLibrary }) => 
      startLibrary({ storage: this.ctx.storage, files: this.env.FILES, setupPassword: this.env.SETUP_PASSWORD?.trim() ?? "" }))
    const library = await this.#library.catch((error: unknown) => {
      // The next request tries again, rather than finding the same failure.
      this.#library = undefined
      throw error
    })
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
    const site = await this.#site(new URL(request.url).origin)
    return site.handler(request)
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
    return env.ARUVI.getByName("library").fetch(new Request(request, { headers }))
  }
} satisfies ExportedHandler<Env>
