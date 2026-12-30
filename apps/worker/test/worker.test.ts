import { runInDurableObject } from "cloudflare:test"
import { env, exports } from "cloudflare:workers"
import { beforeAll, describe, expect, it } from "vitest"
import { accounts, password, setUp, setupPassword, visitor } from "./visitor.ts"

const workersDev = "https://aruvi.someone.workers.dev"
const ownDomain = "https://links.example.com"
const email = "owner@example.com"

let ownerId: string
const owner = visitor(workersDev)
beforeAll(async () => {
  // Whoever finds the address first still isn't the owner.
  const stranger = visitor(workersDev, "203.0.113.66")
  expect(await stranger.json("/api/v1/session")).toMatchObject({ firstRun: true, setup: "password" })
  expect((await stranger.send("/api/auth/sign-up/email", { email: "stranger@example.com", password })).status).toBe(403)
  expect((await stranger.send("/api/auth/sign-up/email", { email: "stranger@example.com", password, setupPassword: "a guess at it" })).status).toBe(403)
  expect((await stranger.send("/api/auth/reset-owner", { setupPassword: "a guess at it" })).status).toBe(403)
  ownerId = await setUp(owner, email)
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

/** People's files, without Aruvi's own backups. */
const savedFiles = async () => (await env.FILES.list()).objects.filter(({ key }) => !key.startsWith("aruvi/"))

it("counts sign-in tries by the address Cloudflare saw, whatever the client claims", async () => {
  const guesser = visitor(ownDomain, "198.51.100.9")
  const statuses: Array<number> = []
  for (let i = 0; i < 12; i++) {
    const response = await guesser.send("/api/auth/sign-in/email", { email, password: "wrong-password" }, { "x-forwarded-for": `198.51.100.${i}` })
    statuses.push(response.status)
  }
  expect(statuses.at(-1)).toBe(429)
})

it("changes a password with the old one, which ends other sessions and unused reset links", async () => {
  const next = "a-brand-new-password"
  const elsewhere = visitor(ownDomain, "203.0.113.8")
  expect((await elsewhere.send("/api/auth/sign-in/email", { email, password })).status).toBe(200)
  const reset: any = await (await visitor(ownDomain, "203.0.113.9").send("/api/auth/reset-owner", { setupPassword })).json()
  const entries = async () => (await owner.json("/api/v1/activity")).entries.filter(({ action }: { action: string }) => action === "change-password")

  const change = (currentPassword: string, newPassword: string) =>
    owner.send("/api/auth/change-password", { currentPassword, newPassword, revokeOtherSessions: true })
  expect((await change("not-the-password", next)).status).toBe(400)
  expect(await entries()).toEqual([])
  expect((await elsewhere.fetch("/api/v1/items")).status).toBe(200)

  expect((await change(password, next)).status).toBe(200)
  expect(await entries()).toHaveLength(1)
  expect((await owner.fetch("/api/v1/items")).status).toBe(200)
  expect((await elsewhere.fetch("/api/v1/items")).status).toBe(401)
  expect((await elsewhere.send("/api/auth/reset-password", { token: reset.token, newPassword: "chosen-with-an-old-link" })).status).toBe(400)
  expect((await change(next, password)).status).toBe(200)
})

it("deletes an account with its whole library, files included", async () => {
  const form = new FormData()
  form.set("file", new File(["\x89PNG\r\n\x1a\n0000"].map((text) => Uint8Array.from(text, (c) => c.charCodeAt(0))), "falls.png"))
  expect((await owner.fetch("/api/v1/items/files", { method: "POST", body: form })).status).toBe(200)
  expect(await savedFiles()).toHaveLength(1)

  expect((await owner.send("/api/auth/delete-user", { password })).status).toBe(200)
  expect(await savedFiles()).toEqual([])
  expect(await runInDurableObject(accounts(), (_, state) =>
    ["user", "session", "account", "library_usage"].map((table) => state.storage.sql.exec(`SELECT COUNT(*) AS n FROM ${table}`).one()["n"]))).toEqual([0, 0, 0, 0])
  expect(await runInDurableObject(env.LIBRARIES.getByName(ownerId), async (_, state) => [
    state.storage.sql.exec("SELECT name FROM sqlite_master WHERE substr(name, 1, 4) != '_cf_'").toArray(),
    await state.storage.getAlarm(),
    (await state.storage.list()).size
  ])).toEqual([[], null, 0])
})
