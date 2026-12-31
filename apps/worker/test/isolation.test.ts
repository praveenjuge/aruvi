import { Api } from "@aruvi/api/Api"
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test"
import { env } from "cloudflare:workers"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { TAB_OWNER } from "../src/Tabs.ts"
import { FILE_KEY } from "../src/StoredFile.ts"
import { ASK_AGAIN, REMEMBERED, VISIT, writeVisit } from "../src/Visit.ts"
import { accounts, join, mailTo, password, setLimits, setUp, tokenOf, visitor } from "./visitor.ts"

const origin = "https://aruvi.someone.workers.dev"
const alice = visitor(origin, "203.0.113.1")
const bob = visitor(origin, "203.0.113.2")
const stranger = visitor(origin, "203.0.113.3")
const ids = { alice: "", bob: "" }
let note: string
let file: string
let share: { readonly id: string; readonly url: string }

/** Every endpoint there is, so a new one is in these tests too. */
const endpoints = Object.values(Api.groups).flatMap((group) =>
  Object.values(group.endpoints).map(({ identifier, method, path }) => ({ group: group.identifier, name: `${group.identifier}.${identifier}`, method, path: path.replace(/:\w+/g, "x") })))

const makeToken = async (who: typeof alice, access: "read" | "write") =>
  (await (await who.send("/api/v1/account/tokens", { name: "Script", access })).json<{ secret: string }>()).secret
const savedIn = (userId: string) =>
  runInDurableObject(env.LIBRARIES.getByName(userId), (_, state) => state.storage.sql.exec<{ note: string }>("SELECT note FROM items ORDER BY note").toArray().map(({ note }) => note))

beforeAll(async () => {
  ids.alice = await setUp(alice, "alice@example.com")
  ids.bob = await join(alice, bob, "bob@example.com")
  note = (await (await alice.send("/api/v1/items/notes", { note: "Alice's secret" })).json<any>()).item.id
  await bob.send("/api/v1/items/notes", { note: "Bob's own" })
  const form = new FormData()
  form.set("file", new File([Uint8Array.from("\x89PNG\r\n\x1a\n0000", (c) => c.charCodeAt(0))], "falls.png"))
  file = (await (await alice.fetch("/api/v1/items/files", { method: "POST", body: form })).json<any>()).item.file.id
  share = await (await alice.send("/api/v1/me/shares", { kind: "item", target: note })).json()
})

describe("two people here", () => {
  it("each have a database of their own, and the accounts never see what's in them", async () => {
    expect(await savedIn(ids.alice)).toEqual(["", "Alice's secret"])
    expect(await savedIn(ids.bob)).toEqual(["Bob's own"])
    const tables = await runInDurableObject(accounts(), (_, state) => state.storage.sql.exec<{ name: string }>("SELECT name FROM sqlite_master").toArray().map(({ name }) => name))
    expect(tables).toContain("user")
    expect(tables).not.toContain("items")
    const theirs = await runInDurableObject(env.LIBRARIES.getByName(ids.bob), (_, state) => state.storage.sql.exec<{ name: string }>("SELECT name FROM sqlite_master").toArray().map(({ name }) => name))
    for (const table of ["user", "session", "account", "api_tokens"]) expect(theirs).not.toContain(table)
  })

  it("can't reach each other's items, files and links, signed in or with a token", async () => {
    const secret = await makeToken(bob, "write")
    for (const headers of [{}, { authorization: `Bearer ${secret}` }] as Array<Record<string, string>>) {
      const who = headers["authorization"] === undefined ? bob : stranger
      expect((await who.fetch(`/api/v1/items/${note}`, { headers })).status).toBe(404)
      expect((await who.fetch(`/api/v1/files/${file}`, { headers })).status).toBe(404)
      const list = await (await who.fetch("/api/v1/items", { headers })).json<any>()
      expect(list.items.map((item: any) => item.note)).toEqual(["Bob's own"])
    }
    expect((await bob.fetch(`/api/v1/me/shares/${share.id}`, { method: "DELETE" })).status).toBe(404)
    expect((await bob.json("/api/v1/me/shares"))).toEqual([])
    expect((await stranger.fetch(new URL(share.url).pathname)).status).toBe(200)
    expect((await stranger.fetch(new URL(share.url).pathname.replace(ids.alice, ids.bob))).status).toBe(404)
  })

  it("can't manage each other's tokens, devices and agents, and only the owner is the admin", async () => {
    await makeToken(alice, "read")
    const [token] = await alice.json("/api/v1/account/tokens")
    const [session] = await alice.json("/api/v1/account/sessions")
    expect((await bob.fetch(`/api/v1/account/tokens/${token.id}`, { method: "DELETE" })).status).toBe(404)
    expect((await bob.fetch(`/api/v1/account/sessions/${session.id}`, { method: "DELETE" })).status).toBe(404)
    for (const { name, method, path } of endpoints.filter(({ group }) => group === "admin")) {
      expect((await bob.fetch(path, { method })).status, name).toBe(403)
    }
  })
})

it("a stranger gets nothing from any endpoint but the session", async () => {
  const open: Array<string> = []
  for (const { name, method, path } of endpoints) if ((await stranger.fetch(path, { method })).status !== 401) open.push(name)
  expect(open).toEqual(["session.get"])
})

describe("being the admin", () => {
  it("takes the admin themselves, not a token or an agent of theirs, and so does everything about their account", async () => {
    const headers = { authorization: `Bearer ${await makeToken(alice, "write")}` }
    expect((await stranger.fetch("/api/v1/items", { headers })).status).toBe(200)
    const open: Array<string> = []
    for (const { name, method, path } of endpoints.filter(({ group }) => ["admin", "account", "me"].includes(group))) {
      if ((await stranger.fetch(path, { method, headers })).status !== 403) open.push(name)
    }
    // Add a new one only if an agent may do it alone.
    expect(open.toSorted()).toEqual(["me.open", "me.settings", "me.storage", "me.updateSettings"])
  })

  it("can't be asked for when making or changing an account", async () => {
    const carol = visitor(origin, "203.0.113.4")
    await setLimits(alice, { signup: "open" })
    await carol.send("/api/auth/register", { email: "carol@example.com", role: "admin", id: ids.alice })
    await carol.send("/api/auth/join", { token: tokenOf(await mailTo("carol@example.com")), newPassword: password, role: "admin", userId: ids.alice, email: "alice@example.com" })
    await setLimits(alice, { signup: "closed" })
    expect((await carol.send("/api/auth/sign-in/email", { email: "carol@example.com", password, role: "admin" })).status).toBe(200)
    await carol.send("/api/auth/update-user", { role: "admin", id: ids.alice, email: "alice@example.com" })
    const now = (await carol.json("/api/v1/session")).user
    expect(now).toMatchObject({ email: "carol@example.com", role: "member" })
    expect([ids.alice, ids.bob]).not.toContain(now.id)
    expect((await carol.fetch("/api/v1/admin/users")).status).toBe(403)
  })
})

describe("the headers Aruvi's own parts talk in", () => {
  const forged = () => {
    const visit = writeVisit({
      library: ids.alice,
      visitor: { user: { id: ids.alice, email: "alice@example.com", role: "admin" }, actor: { _tag: "Person", source: "web" }, cookie: false },
      terms: { paid: true, ai: null, aiPausedUntil: null, aiLimit: null, filesLimit: null, day: 0, rowsUpTo: 0 },
      at: Date.now()
    })
    return { [VISIT]: visit, [REMEMBERED]: "yes", [TAB_OWNER]: ids.alice, [FILE_KEY]: `${ids.alice}/${file}.png` }
  }
  const paths = () => [
    "/api/v1/items", `/api/v1/items/${note}`, `/api/v1/files/${file}`, "/api/v1/account/tokens", "/api/v1/account/nothing", "/api/v1/admin/users", "/api/v1/nothing",
    "/api/v1/me/settings", "/api/v1/events", "/opds", "/mcp", "/api/v1/session", "/api/nothing", "/api/v1/openapi.json", "/health", `/s/${ids.alice}-${"x".repeat(24)}`,
    "/s/x", "/api//v1/items", "/api/v1/%61dmin/users", "/api/v1/../v1/items", "/API/V1/items", "/mcp/", "/opds/x"
  ]

  it("mean nothing when they come from outside", async () => {
    for (const path of paths()) {
      const response = await stranger.fetch(path, { headers: forged() })
      if (path === "/health") expect(response.headers.get("cache-control")).toBe("no-store")
      if (["/api/v1/session", "/api/v1/openapi.json", "/health"].includes(path)) expect(response.status, path).toBe(200)
      else expect([401, 404], path).toContain(response.status)
      expect(await response.text(), path).not.toContain("alice@example.com")
    }
    expect((await (await bob.fetch("/api/v1/items", { headers: forged() })).json<any>()).items.map((item: any) => item.note)).toEqual(["Bob's own"])
    expect((await bob.fetch(`/api/v1/files/${file}`, { headers: forged() })).status).toBe(404)
  })

  it("never leave with an answer", async () => {
    for (const who of [alice, stranger]) {
      for (const path of paths()) {
        for (const method of ["GET", "HEAD", "POST", "OPTIONS"]) {
          const { headers } = await who.fetch(path, { method })
          expect([...headers.keys()].filter((name) => [VISIT, REMEMBERED, ASK_AGAIN, TAB_OWNER, FILE_KEY].includes(name)), `${method} ${path}`).toEqual([])
        }
      }
    }
  })
})

it("a read-only token changes nothing, in the library or the account", async () => {
  const headers = { authorization: `Bearer ${await makeToken(alice, "read")}` }
  expect((await stranger.fetch("/api/v1/items", { headers })).status).toBe(200)
  expect((await stranger.send("/api/v1/items/notes", { note: "No" }, headers)).status).toBe(403)
  expect((await stranger.fetch(`/api/v1/items/${note}`, { method: "PATCH", headers: { ...headers, "content-type": "application/json" }, body: `{"note":"No"}` })).status).toBe(403)
  expect((await stranger.send("/api/v1/account/tokens", { name: "More", access: "write" }, headers)).status).toBe(403)
  expect((await stranger.send("/api/v1/me/shares", { kind: "item", target: note }, headers)).status).toBe(403)
})

it("a page of another site changes nothing with someone's cookie", async () => {
  for (const path of ["/api/v1/items/notes", "/api/v1/account/tokens", "/api/v1/admin/ai/backfill"]) {
    expect((await alice.send(path, { note: "x", name: "x", access: "read", email: "x@example.com" }, { origin: "https://evil.example" })).status, path).toBe(403)
  }
})

it("a library with nothing left to do sleeps for good, and takes no part in the day", async () => {
  const library = env.LIBRARIES.getByName(ids.bob)
  await runDurableObjectAlarm(library)
  await runInDurableObject(library, async (_, state) => {
    await state.storage.delete("changed-at")
  })
  await runDurableObjectAlarm(library)
  await vi.waitFor(async () => {
    const next = await runInDurableObject(library, (_, state) => state.storage.getAlarm())
    expect(next === null || next > Date.now() + 60 * 60_000).toBe(true)
  })
})

it("deleting one leaves nothing of theirs, and everything of the other's", async () => {
  const token = await makeToken(bob, "write")
  const { url } = await (await bob.send("/api/v1/me/shares", { kind: "item", target: (await bob.json("/api/v1/items")).items[0].id })).json<{ url: string }>()
  expect((await stranger.fetch(new URL(url).pathname)).status).toBe(200)
  const before = await savedIn(ids.alice)

  expect((await alice.fetch(`/api/v1/admin/users/${ids.alice}`, { method: "DELETE" })).status).toBe(400)
  expect((await alice.fetch(`/api/v1/admin/users/${ids.bob}`, { method: "DELETE" })).status).toBe(204)
  expect((await bob.fetch("/api/v1/items")).status).toBe(401)
  expect((await stranger.fetch("/api/v1/items", { headers: { authorization: `Bearer ${token}` } })).status).toBe(401)
  expect((await stranger.fetch(new URL(url).pathname)).status).toBe(404)
  expect((await bob.send("/api/auth/sign-in/email", { email: "bob@example.com", password })).status).toBe(401)
  expect((await env.FILES.list()).objects.filter(({ key }) => key.includes(ids.bob))).toEqual([])
  expect(await savedIn(ids.alice)).toEqual(before)
  expect((await alice.fetch(`/api/v1/files/${file}`)).status).toBe(200)
})
