import { env, exports } from "cloudflare:workers"
import { runInDurableObject } from "cloudflare:test"
import { beforeAll, describe, expect, it } from "vitest"

const workersDev = "https://aruvi.someone.workers.dev"
const ownDomain = "https://links.example.com"
const email = "owner@example.com"
const password = "test-password-123"
const setupPassword = "test-setup-password"

/** Someone at one of the library's addresses, keeping the cookies they're given. */
const visitor = (origin: string, ip = "203.0.113.7") => {
  const cookies = new Map<string, string>()
  const fetch = async (path: string, init: { method?: string; headers?: Record<string, string>; body?: string | FormData | URLSearchParams } = {}) => {
    const headers = new Headers(init.headers)
    headers.set("origin", origin)
    headers.set("cf-connecting-ip", ip)
    if (cookies.size > 0) headers.set("cookie", [...cookies].map((pair) => pair.join("=")).join("; "))
    const response = await exports.default.fetch(new Request(origin + path, { ...init, headers, redirect: "manual" }))
    for (const cookie of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie)!
      cookies.set(name!, value!)
    }
    return response
  }
  const send = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) })
  const json = async (path: string): Promise<any> => (await fetch(path)).json()
  return { fetch, send, json }
}

const tables = ["user", "session", "account", "items", "items_fts", "files", "activity"]
const rowCounts = () =>
  runInDurableObject(env.ARUVI.getByName("library"), (_, state) =>
    Object.fromEntries(tables.map((table) => [table, state.storage.sql.exec(`SELECT COUNT(*) AS n FROM ${table}`).one()["n"]])))

const owner = visitor(workersDev)
beforeAll(async () => {
  // Whoever finds the address first still isn't the owner.
  const stranger = visitor(workersDev, "203.0.113.66")
  expect(await stranger.json("/api/v1/session")).toMatchObject({ firstRun: true, setup: "password" })
  expect((await stranger.send("/api/auth/sign-up/email", { email: "stranger@example.com", password })).status).toBe(403)
  expect((await stranger.send("/api/auth/sign-up/email", { email: "stranger@example.com", password, setupPassword: "a guess at it" })).status).toBe(403)
  expect((await stranger.send("/api/auth/reset-owner", { setupPassword: "a guess at it" })).status).toBe(403)
  expect((await owner.send("/api/auth/sign-up/email", { email, password, setupPassword })).status).toBe(200)
})

describe("addresses", () => {
  it("answers at its owner's domain and at workers.dev, with one library", async () => {
    expect((await owner.send("/api/v1/items/notes", { note: "Kolam patterns" })).status).toBe(200)

    const atDomain = visitor(ownDomain)
    expect((await atDomain.send("/api/auth/sign-in/email", { email, password })).status).toBe(200)
    expect((await atDomain.json("/api/v1/items")).items).toMatchObject([{ note: "Kolam patterns" }])
    // The first address keeps working, still signed in.
    expect((await owner.json("/api/v1/items")).total).toBe(1)
  })

  it("points agents at the address they asked, so each can connect", async () => {
    for (const origin of [workersDev, ownDomain]) {
      const discovery = await visitor(origin).json("/.well-known/oauth-protected-resource/mcp")
      expect(discovery).toMatchObject({ resource: `${origin}/mcp`, authorization_servers: [`${origin}/api/auth`] })
      const device = await visitor(origin).fetch("/api/auth/device/code", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: "aruvi-cli", scope: "openid offline_access", resource: `${origin}/api/v1` })
      })
      expect(await device.json()).toMatchObject({ verification_uri: `${origin}/device` })
    }
  })

  it("makes shared links at the address they were made from", async () => {
    const [item] = (await owner.json("/api/v1/items")).items
    const shared: any = await (await owner.send("/api/v1/me/shares", { kind: "item", target: item.id })).json()
    expect(shared.url).toMatch(`${workersDev}/s/`)
  })

  it("sends the web app with the same protective headers as the API", async () => {
    const names = ["x-content-type-options", "referrer-policy", "x-frame-options", "cross-origin-opener-policy", "permissions-policy", "strict-transport-security"]
    const headersOf = async (path: string) => {
      const { headers } = await visitor(ownDomain).fetch(path)
      return Object.fromEntries(names.map((name) => [name, headers.get(name)]))
    }
    const api = await headersOf("/api/v1/session")
    expect(Object.values(api)).not.toContain(null)
    expect(await headersOf("/")).toEqual(api)
  })

  it("sends plain http to https", async () => {
    const response = await exports.default.fetch(new Request("http://links.example.com/mcp?a=1", { redirect: "manual" }))
    expect(response.status).toBe(308)
    expect(response.headers.get("location")).toBe("https://links.example.com/mcp?a=1")
  })
})

it("counts sign-in tries by the address Cloudflare saw, whatever the client claims", async () => {
  const guesser = visitor(ownDomain, "198.51.100.9")
  const statuses: Array<number> = []
  for (let i = 0; i < 12; i++) {
    const response = await guesser.send("/api/auth/sign-in/email", { email, password: "wrong-password" }, { "x-forwarded-for": `198.51.100.${i}` })
    statuses.push(response.status)
  }
  expect(statuses.at(-1)).toBe(429)
})

it("deletes an account with its whole library, files included", async () => {
  const form = new FormData()
  form.set("file", new File(["\x89PNG\r\n\x1a\n0000"].map((text) => Uint8Array.from(text, (c) => c.charCodeAt(0))), "falls.png"))
  expect((await owner.fetch("/api/v1/items/files", { method: "POST", body: form })).status).toBe(200)
  expect((await env.FILES.list()).objects).toHaveLength(1)

  expect((await owner.send("/api/auth/delete-user", { password })).status).toBe(200)
  expect((await env.FILES.list()).objects).toEqual([])
  expect(await rowCounts()).toEqual(Object.fromEntries(tables.map((table) => [table, 0])))
})
