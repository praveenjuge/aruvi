import { abortAllDurableObjects, runInDurableObject } from "cloudflare:test"
import { env } from "cloudflare:workers"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { join, password, setUp, visitor } from "./visitor.ts"

const origin = "https://aruvi.someone.workers.dev"
const owner = visitor(origin, "203.0.113.1")
const guest = visitor(origin, "203.0.113.2")
const phone = visitor(origin, "203.0.113.3")
const stranger = visitor(origin, "203.0.113.4")
let guestId: string

const timings = (response: Response) => (response.headers.get("server-timing") ?? "").split(", ").map((timing) => timing.split(";")[0]).sort((a = "", b = "") => a.localeCompare(b))
const asksAccounts = (response: Response) => timings(response).includes("accounts")
/** Asks until the Worker knows who this is without the accounts. */
const settle = async (who: typeof owner, headers: Record<string, string> = {}) => {
  expect((await who.fetch("/api/v1/items", { headers })).status).toBe(200)
  const again = await who.fetch("/api/v1/items", { headers })
  expect(again.status).toBe(200)
  expect(asksAccounts(again)).toBe(false)
}
const signIn = async () => expect((await phone.send("/api/auth/sign-in/email", { email: "guest@example.com", password })).status).toBe(200)

beforeAll(async () => {
  await setUp(owner)
  guestId = await join(owner, guest, "guest@example.com")
})
afterEach(() => vi.restoreAllMocks())

describe("someone who's signed in", () => {
  it("is asked about once a minute, and the browser sees where the time went", async () => {
    const first = await owner.fetch("/api/v1/tags")
    expect(timings(first)).toEqual(["accounts", "database", "library"])
    const second = await owner.fetch("/api/v1/items")
    expect(timings(second)).toEqual(["database", "library"])
    expect(second.headers.get("server-timing")).toMatch(/database;desc="\d+ rows read"/)

    const now = Date.now
    vi.spyOn(Date, "now").mockImplementation(() => now() + 61_000)
    expect(asksAccounts(await owner.fetch("/api/v1/items"))).toBe(true)
    expect(asksAccounts(await owner.fetch("/api/v1/items"))).toBe(false)
  })

  it("shows a stranger no timings", async () => {
    for (const path of ["/api/v1/items", "/api/v1/session", "/s/x", "/mcp"]) {
      expect((await stranger.fetch(path)).headers.get("server-timing"), path).toBeNull()
    }
  })

  it("is out at once after a sign-out, here or from afar, also once the library slept", async () => {
    await signIn()
    await settle(phone)
    const phones = (await guest.json("/api/v1/account/sessions")).find((session: any) => !session.current)
    await guest.fetch(`/api/v1/account/sessions/${phones.id}`, { method: "DELETE" })
    await abortAllDurableObjects()
    expect((await phone.fetch("/api/v1/items")).status).toBe(401)
  })

  it("loses nothing they send while someone else signs out", async () => {
    await signIn()
    await settle(guest)
    await phone.send("/api/auth/sign-out", {})
    const saved = await guest.send("/api/v1/items/notes", { note: "Sent once" })
    expect(saved.status).toBe(200)
    expect(asksAccounts(saved)).toBe(true)
    expect((await guest.json("/api/v1/items?q=sent")).total).toBe(1)
  })

  it("is out at once when it's a token that was deleted", async () => {
    const { secret, token } = await (await guest.send("/api/v1/account/tokens", { name: "Script", access: "read" })).json<any>()
    const headers = { authorization: `Bearer ${secret}` }
    await settle(stranger, headers)
    expect((await stranger.fetch("/api/v1/items/notes", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ note: "No" }) })).status).toBe(403)
    // Each way in is its own, so what a token opens over REST says nothing about MCP.
    expect((await stranger.fetch("/mcp", { method: "POST", headers })).status).toBe(401)
    await guest.fetch(`/api/v1/account/tokens/${token.id}`, { method: "DELETE" })
    expect((await stranger.fetch("/api/v1/items", { headers })).status).toBe(401)
  })

  it("gets everything the app opens with in one answer", async () => {
    await guest.send("/api/v1/items/notes", { note: "Kolam", tags: ["art"] })
    const opened = await guest.json("/api/v1/me/open?q=&state=active&offset=0&limit=60")
    expect(opened).toEqual({
      settings: await guest.json("/api/v1/me/settings"),
      folders: await guest.json("/api/v1/folders"),
      tags: await guest.json("/api/v1/tags"),
      items: await guest.json("/api/v1/items?q=&state=active&offset=0&limit=60")
    })
    expect((await guest.json("/api/v1/me/open?folder=nothing")).items).toBeNull()
  })

  it("can't bring a deleted library back", async () => {
    await settle(guest)
    expect((await owner.fetch(`/api/v1/admin/users/${guestId}`, { method: "DELETE" })).status).toBe(204)
    await abortAllDurableObjects()
    expect((await guest.fetch("/api/v1/items")).status).toBe(401)
    const left = await runInDurableObject(env.LIBRARIES.getByName(guestId), async (_, state) => [...(await state.storage.list()).keys()])
    expect(left).toEqual([])
  })
})
