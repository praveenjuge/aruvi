import { evictDurableObject } from "cloudflare:test"
import { env } from "cloudflare:workers"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { join, mailTo, password, setUp, tokenOf, visitor } from "./visitor.ts"

const origin = "https://aruvi.someone.workers.dev"
const owner = visitor(origin)
const tab = async (who: ReturnType<typeof visitor>, headers: Record<string, string> = {}) => {
  const response = await who.fetch("/api/v1/events", { headers: { upgrade: "websocket", ...headers } })
  const messages: Array<any> = []
  response.webSocket?.accept()
  response.webSocket?.addEventListener("message", ({ data }) => {
    messages.push(data === "pong" ? data : JSON.parse(data as string))
  })
  let closed = false
  response.webSocket?.addEventListener("close", () => {
    closed = true
  })
  return { status: response.status, socket: response.webSocket!, messages, hungUp: () => vi.waitFor(() => expect(closed).toBe(true), { timeout: 4000 }) }
}

let ownerId: string
beforeAll(async () => {
  ownerId = await setUp(owner)
})

describe("an open tab", () => {
  it("hears about changes, also after its connection's keeper went to sleep", async () => {
    const { status, socket, messages } = await tab(owner)
    expect(status).toBe(101)
    // It has nothing that keeps it awake, or this would fail.
    await evictDurableObject(env.TABS.getByName(ownerId))

    const { item }: any = await (await owner.send("/api/v1/items/notes", { note: "Kolam" })).json()
    await vi.waitFor(() => expect(messages.flat()).toContainEqual({ kind: "items", ids: [item.id] }), { timeout: 4000 })
    socket.send("ping")
    await vi.waitFor(() => expect(messages).toContain("pong"))
    socket.close()
  })

  it("has to be its owner's, on Aruvi's own page", async () => {
    expect((await tab(visitor(origin), { "x-aruvi-tab-owner": "someone" })).status).toBe(401)
    const session = await owner.fetch("/api/v1/events", { headers: { upgrade: "websocket" } }).then((response) => response.status)
    expect(session).toBe(101)
    expect((await tab(owner, { origin: "https://evil.example" })).status).toBe(403)
  })
  it("is hung up on once what opened it no longer counts", async () => {
    const guest = visitor(origin, "203.0.113.8")
    const phone = visitor(origin, "203.0.113.9")
    const guestId = await join(owner, guest, "guest@example.com")
    const signIn = async (secret = password) => expect((await phone.send("/api/auth/sign-in/email", { email: "guest@example.com", password: secret })).status).toBe(200)

    await signIn()
    const signedOut = await tab(phone)
    await phone.send("/api/auth/sign-out", {})
    await signedOut.hungUp()

    await signIn()
    const signedOutFromAfar = await tab(phone)
    const phones = (await guest.json("/api/v1/account/sessions")).find((session: any) => !session.current)
    await guest.fetch(`/api/v1/account/sessions/${phones.id}`, { method: "DELETE" })
    await signedOutFromAfar.hungUp()

    await signIn()
    const oneOfTheOthers = await tab(phone)
    await guest.send("/api/v1/account/sessions/sign-out-others", {})
    await oneOfTheOthers.hungUp()

    const { secret, token } = await (await guest.send("/api/v1/account/tokens", { name: "Script", access: "read" })).json<any>()
    const script = await tab(visitor(origin), { authorization: `Bearer ${secret}` })
    await guest.fetch(`/api/v1/account/tokens/${token.id}`, { method: "DELETE" })
    await script.hungUp()

    const beforeReset = await tab(guest)
    await phone.send("/api/auth/request-password-reset", { email: "guest@example.com" })
    await phone.send("/api/auth/reset-password", { token: tokenOf(await mailTo("guest@example.com")), newPassword: "another-password-1" })
    await beforeReset.hungUp()

    await signIn("another-password-1")
    const deleted = await tab(phone)
    expect((await owner.fetch(`/api/v1/admin/users/${guestId}`, { method: "DELETE" })).status).toBe(204)
    await deleted.hungUp()
    expect((await tab(phone)).status).toBe(401)
  }, 30_000)
})
