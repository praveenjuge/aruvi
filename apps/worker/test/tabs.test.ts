import { evictDurableObject } from "cloudflare:test"
import { env } from "cloudflare:workers"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { password, setupPassword, visitor } from "./visitor.ts"

const origin = "https://aruvi.someone.workers.dev"
const owner = visitor(origin)
const tab = async (who: ReturnType<typeof visitor>, headers: Record<string, string> = {}) => {
  const response = await who.fetch("/api/v1/events", { headers: { upgrade: "websocket", ...headers } })
  const messages: Array<any> = []
  response.webSocket?.accept()
  response.webSocket?.addEventListener("message", ({ data }) => {
    messages.push(data === "pong" ? data : JSON.parse(data as string))
  })
  return { status: response.status, socket: response.webSocket!, messages }
}

beforeAll(async () => {
  expect((await owner.send("/api/auth/sign-up/email", { email: "owner@example.com", password, setupPassword })).status).toBe(200)
})

describe("an open tab", () => {
  it("hears about changes, also after its connection's keeper went to sleep", async () => {
    const { status, socket, messages } = await tab(owner)
    expect(status).toBe(101)
    // It has nothing that keeps it awake, or this would fail.
    await evictDurableObject(env.TABS.getByName("tabs"))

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
})
