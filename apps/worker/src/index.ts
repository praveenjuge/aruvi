import { isLoopback } from "@aruvi/api/urls"
import type { SecurityNote } from "@aruvi/core/account/SecurityLog"
import type { AiBinding } from "@aruvi/core/ai/WorkersAi"
import type { Report } from "@aruvi/core/Terms"
import { DurableObject } from "cloudflare:workers"
import type { startAccounts } from "./Accounts.ts"
import type { Site } from "./Home.ts"
import { forget, recall, remember, visitorKey } from "./KnownVisitors.ts"
import type { startLibrary } from "./Library.ts"
import { serveFile } from "./StoredFile.ts"
import { TAB_OWNER, Tabs } from "./Tabs.ts"
import { ASK_AGAIN, isForAccounts, readVisit, REMEMBERED, VISIT } from "./Visit.ts"

export { Tabs }

export interface Env {
  readonly ACCOUNTS: DurableObjectNamespace<Accounts>
  readonly LIBRARIES: DurableObjectNamespace<Library>
  readonly TABS: DurableObjectNamespace<Tabs>
  readonly ASSETS: Fetcher
  readonly FILES: R2Bucket
  readonly AI: AiBinding
  readonly EMAIL: SendEmail
  readonly ADMIN_EMAIL?: string
  readonly EMAIL_FROM?: string
  /** Written by `tooling/scripts/deploy.ts`: the repository, its branch, and whether updates are on. */
  readonly ARUVI_SOURCE?: string
}

const ACCOUNTS = "accounts"

const MAX_KEPT_BODY = 256 * 1024

/** A Worker with a wildcard route could be asked for at any number of addresses. Only the latest few stay loaded. */
const MAX_SITES = 8

const RETRY = 5 * 60_000
const LONGEST_RETRY = 6 * 60 * 60_000
const BROKEN_SHIFTS = "broken-shifts"

interface Home {
  readonly siteAt: (origin: string) => Site
  readonly finishLater: () => Promise<void>
  readonly work: () => Promise<void>
}

/**
 * A Durable Object with a database, web requests and work that an alarm wakes
 * it for. It loads its code on first use, because Cloudflare gives a Worker
 * only a second to start.
 */
abstract class AruviObject<H extends Home> extends DurableObject<Env> {
  #home: Promise<H> | undefined
  readonly #sites = new Map<string, Site>()

  protected abstract start(): Promise<H>

  protected open() {
    this.#home ??= this.start().catch((error: unknown) => {
      // The next request tries again, rather than finding the same failure.
      this.#home = undefined
      throw error
    })
    return this.#home
  }

  protected async serve(home: H, request: Request) {
    const { origin } = new URL(request.url)
    const site = this.#sites.get(origin) ?? home.siteAt(origin)
    // Reinserted, so the map is ordered from the longest unused to the latest.
    this.#sites.delete(origin)
    this.#sites.set(origin, site)
    for (const [oldest, unused] of this.#sites) {
      if (this.#sites.size <= MAX_SITES) break
      this.#sites.delete(oldest)
      this.ctx.waitUntil(unused.dispose())
    }
    const response = await site.handler(request)
    if (request.method !== "GET" && request.method !== "HEAD") this.ctx.waitUntil(home.finishLater())
    return response
  }

  protected async work() {
    await (await this.open()).work()
  }

  override async alarm() {
    const broken = await this.ctx.storage.get<number>(BROKEN_SHIFTS) ?? 0
    try {
      await this.work()
      if (broken > 0) await this.ctx.storage.delete(BROKEN_SHIFTS)
    } catch (error) {
      // Cloudflare gives up on an alarm that keeps failing, so a broken one sets the next itself.
      console.error("A shift of background work broke.", error)
      await this.ctx.storage.setAlarm(Date.now() + Math.min(LONGEST_RETRY, RETRY * 2 ** broken))
      await this.ctx.storage.put(BROKEN_SHIFTS, broken + 1)
    }
  }
}

export class Accounts extends AruviObject<Awaited<ReturnType<typeof startAccounts>>> {
  protected override async start() {
    const { startAccounts } = await import("./Accounts.ts")
    return startAccounts({
      storage: this.ctx.storage,
      files: this.env.FILES,
      email: {
        adminEmail: this.env.ADMIN_EMAIL ?? "",
        from: this.env.EMAIL_FROM ?? "",
        send: (mail) => this.env.EMAIL.send(mail)
      },
      source: this.env.ARUVI_SOURCE,
      libraryOf: (userId) => this.env.LIBRARIES.getByName(userId),
      tabsOf: (userId) => this.env.TABS.getByName(userId)
    })
  }

  override async fetch(request: Request) {
    return this.serve(await this.open(), request)
  }

  async checkIn(userId: string, report: Report) {
    return (await this.open()).checkIn(userId, report)
  }
}

const OWNER = "owner"
const SIGNED_OUT_AT = "signed-out-at"

export class Library extends AruviObject<Awaited<ReturnType<typeof startLibrary>>> {
  #erased = false

  protected override async start() {
    if (this.#erased) throw new Error("This library was erased.")
    let owner = await this.ctx.storage.get<string>(OWNER)
    if (owner === undefined) {
      owner = this.ctx.id.name
      if (owner === undefined) throw new Error("A library is opened by its owner's id.")
      await this.ctx.storage.put(OWNER, owner)
    }
    const userId = owner
    const { startLibrary } = await import("./Library.ts")
    return startLibrary({
      owner: userId,
      storage: this.ctx.storage,
      files: this.env.FILES,
      ai: this.env.AI,
      checkIn: (report) => this.env.ACCOUNTS.getByName(ACCOUNTS).checkIn(userId, report),
      ringTabs: (message) => this.env.TABS.getByName(userId).ring(message)
    })
  }

  override async fetch(request: Request) {
    const visit = readVisit(request.headers.get(VISIT)!)
    if (request.headers.has(REMEMBERED) && !(await this.stillHolds(visit.at))) {
      return new Response(null, { status: 401, headers: { [ASK_AGAIN]: "yes" } })
    }
    const home = await this.open()
    home.newTurn()
    this.ctx.waitUntil(home.agree(visit.terms, visit.at))
    const before = home.rowsRead()
    const response = await this.serve(home, request)
    // Cloudflare's clock stands still while a database works, so this says how much it read instead.
    if (visit.visitor !== null) response.headers.append("server-timing", `database;desc="${home.rowsRead() - before} rows read"`)
    return response
  }

  /** Whether nobody has signed out, and the library wasn't erased, since the accounts said who this is. */
  protected async stillHolds(at: number) {
    const kept = await this.ctx.storage.get<string | number>([OWNER, SIGNED_OUT_AT])
    return kept.has(OWNER) && at > Number(kept.get(SIGNED_OUT_AT) ?? 0)
  }

  /** Someone signed out or was disconnected, at this time by the accounts' clock. */
  async signedOut(at: number) {
    if (await this.ctx.storage.get(OWNER) !== undefined) await this.ctx.storage.put(SIGNED_OUT_AT, at)
  }

  async wake() {
    if (await this.ctx.storage.get(OWNER) !== undefined) await this.open()
  }

  protected override async work() {
    if (await this.ctx.storage.get(OWNER) === undefined) return
    const home = await this.open()
    home.newTurn()
    await home.work()
  }

  async note(note: SecurityNote) {
    await (await this.open()).note(note)
  }

  async catchUp() {
    await (await this.open()).catchUp()
  }

  stop() {
    this.ctx.abort("The library is being erased.")
  }

  /** Erases the library for good, with its files and backups. Call `stop` first, so nothing is still writing. */
  async erase() {
    this.#erased = true
    const { eraseLibrary } = await import("./Library.ts")
    await eraseLibrary(this.ctx.id.name!, this.ctx.storage, this.env.FILES)
  }
}

export default {
  async fetch(request, env, ctx) {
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
    for (const name of [VISIT, REMEMBERED]) headers.delete(name)
    const accounts = env.ACCOUNTS.getByName(ACCOUNTS)
    if (isForAccounts(url.pathname)) return accounts.fetch(new Request(request, { headers }))

    const timings: Array<string> = []
    let kept: ArrayBuffer | undefined
    const timed = async (name: string, asked: Promise<Response>) => {
      const from = performance.now()
      const answer = await asked
      timings.push(`${name};dur=${Math.round(performance.now() - from)}`)
      return answer
    }
    const send = async (visit: string, remembered = false) => {
      const sent = new Headers(headers)
      sent.set(VISIT, visit)
      if (remembered) sent.set(REMEMBERED, "yes")
      const { library, visitor } = readVisit(visit)
      const answer = await timed("library", env.LIBRARIES.getByName(library).fetch(new Request(request, { headers: sent, ...(kept === undefined ? {} : { body: kept }) })))
      if (answer.headers.has(ASK_AGAIN)) return undefined
      const served = url.pathname.startsWith("/api/v1/files/") ? await serveFile(request, answer, env.FILES) : answer
      if (visitor === null) return served
      const shown = new Response(served.body, served)
      shown.headers.append("server-timing", timings.join(", "))
      return shown
    }

    const key = await visitorKey(url, headers)
    const known = key === undefined ? undefined : recall(key)
    if (known?.visit !== undefined) {
      // It may have to be sent twice, so a large one is worth asking for first.
      const small = request.body === null || Number(headers.get("content-length") ?? Infinity) <= MAX_KEPT_BODY
      if (small) {
        if (request.body !== null) kept = await request.arrayBuffer()
        const answer = await send(known.visit, true)
        if (answer !== undefined) return answer
        forget(key!)
      }
    } else if (known !== undefined) {
      // Both may be asleep, and they were in this library before.
      ctx.waitUntil(env.LIBRARIES.getByName(known.library).wake().catch(() => {}))
    }

    // The accounts never need what's being sent, which can be a large file.
    const asking = new Headers(headers)
    for (const name of ["content-length", "transfer-encoding", "upgrade"]) asking.delete(name)
    const answer = await timed("accounts", accounts.fetch(new Request(url, { method: request.method, headers: asking })))
    const owner = answer.headers.get(TAB_OWNER)
    if (owner !== null) {
      return headers.get("upgrade") === "websocket"
        ? env.TABS.getByName(owner).fetch(request)
        : new Response("Open this as a WebSocket.", { status: 426, headers: { upgrade: "websocket" } })
    }
    const visit = answer.headers.get(VISIT)
    if (visit === null) return answer
    if (key !== undefined) remember(key, visit)
    return (await send(visit))!
  }
} satisfies ExportedHandler<Env>
