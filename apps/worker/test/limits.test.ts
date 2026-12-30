import { env } from "cloudflare:workers"
import { runDurableObjectAlarm } from "cloudflare:test"
import { beforeAll, expect, it, vi } from "vitest"
import { invite, password, reopenWith, setUp, visitor } from "./visitor.ts"

const origin = "https://aruvi.someone.workers.dev"
const owner = visitor(origin, "203.0.113.1")
const guest = visitor(origin, "203.0.113.2")
let guestId: string
const run = vi.fn(async () => Response.json({
  id: "1", object: "chat.completion", created: 1, model: "c",
  choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify({ summary: "Short.", tags: [] }) }, finish_reason: "stop" }],
  usage: { prompt_tokens: 9000, completion_tokens: 1000, total_tokens: 10_000 }
}))

const setLimits = async (who: typeof owner, limits: Record<string, unknown>) =>
  who.fetch("/api/v1/admin/limits", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(limits) })
const upload = (who: typeof owner, size: number, path = "/api/v1/items/files") => {
  const bytes = new Uint8Array(size)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const form = new FormData()
  form.set("file", new File([bytes], "falls.png"))
  return who.fetch(path, { method: "POST", body: form })
}
const signUp = (n: number) =>
  visitor(origin, `198.51.100.${n}`).send("/api/auth/sign-up/email", { email: `person-${n}@example.com`, password })
const savedFiles = async () => (await env.FILES.list()).objects.filter(({ key }) => key.startsWith(`${guestId}/`))

beforeAll(async () => {
  await setUp(owner)
  guestId = await invite(owner, guest, "guest@example.com")
})

it("only the admin sets limits, and only ones that make sense", async () => {
  expect((await setLimits(guest, { filesLimit: 1 })).status).toBe(403)
  expect((await guest.fetch("/api/v1/admin/limits")).status).toBe(403)
  for (const wrong of [{ filesLimit: -1 }, { accountLimit: 0 }, { aiLimit: 0.5 }, { signup: "anyone" }]) expect((await setLimits(owner, wrong)).status).toBe(400)
  expect(await owner.json("/api/v1/admin/limits")).toEqual({ signup: "invites", accountLimit: 100, filesLimit: null, aiLimit: null })
})

it("anyone can join only once the admin allows it, and never more than there's room for, even all at once", async () => {
  expect((await signUp(1)).status).toBe(403)
  expect(await visitor(origin).json("/api/v1/session")).toMatchObject({ signupOpen: false })
  await setLimits(owner, { signup: "open", accountLimit: 5 })
  expect(await visitor(origin).json("/api/v1/session")).toMatchObject({ signupOpen: true })
  // One that fails gives its place back.
  expect((await visitor(origin, "198.51.100.99").send("/api/auth/sign-up/email", { email: "guest@example.com", password })).status).toBe(422)

  const statuses = await Promise.all(Array.from({ length: 8 }, (_, n) => signUp(n + 1).then(({ status }) => status)))
  expect(statuses.filter((status) => status === 200)).toHaveLength(3)
  expect(statuses.filter((status) => status === 403)).toHaveLength(5)
  const users = await owner.json("/api/v1/admin/users")
  expect(users).toHaveLength(5)
  expect(users.filter(({ role }: { role: string }) => role === "admin")).toHaveLength(1)
  expect(await visitor(origin).json("/api/v1/session")).toMatchObject({ signupOpen: false })
  // The owner can still let someone in.
  await invite(owner, visitor(origin, "198.51.100.50"), "friend@example.com")
})

it("once someone's room for files is used up, links and notes still save, and files don't", async () => {
  expect((await upload(guest, 60_000)).status).toBe(200)
  await setLimits(owner, { filesLimit: 100_000 })
  const refused = await upload(guest, 60_000)
  expect(refused.status).toBe(400)
  expect(await refused.text()).toContain("links and notes still save")
  expect(await savedFiles()).toHaveLength(1)
  expect(await guest.json("/api/v1/me/storage")).toMatchObject({ room: { used: 60_000, limit: 100_000 } })

  // Side by side, each would fit by itself.
  const statuses = await Promise.all(Array.from({ length: 4 }, () => upload(guest, 30_000).then(({ status }) => status)))
  expect(statuses.filter((status) => status === 200)).toHaveLength(1)
  expect(await savedFiles()).toHaveLength(2)

  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    new Response("<title>Monsoon</title><article><p>The first rain came in June, a week late, and stayed for a month.</p></article>", { headers: { "content-type": "text/html" } }))
  expect((await upload(guest, 10_000)).status).toBe(200)
  const { item } = await (await guest.send("/api/v1/items/links", { url: "https://example.com/monsoon" })).json<any>()
  expect((await upload(guest, 5000, `/api/v1/items/${item.id}/cover`)).status).toBe(400)
  await runDurableObjectAlarm(env.LIBRARIES.getByName(guestId))
  await vi.waitFor(async () => expect((await guest.json(`/api/v1/items/${item.id}`)).fetchStatus).toBe("ok"))
  expect(await savedFiles()).toHaveLength(3)
  expect((await guest.send("/api/v1/items/notes", { note: "Still saves" })).status).toBe(200)

  // The owner sees it, and has room of their own.
  expect((await owner.json("/api/v1/admin/users")).find(({ id }: { id: string }) => id === guestId)).toMatchObject({ filesBytes: 100_000 })
  expect((await upload(owner, 60_000)).status).toBe(200)
  await setLimits(owner, { filesLimit: null })
  expect((await upload(guest, 60_000)).status).toBe(200)
  vi.restoreAllMocks()
})

it("AI rests for the day once someone used their part of it, and for nobody else", async () => {
  await reopenWith(guestId, { AI: { run } as unknown as Ai })
  // One summary here takes about 109.
  await setLimits(owner, { aiLimit: 200 })
  for (let n = 0; n < 5; n++) await guest.send("/api/v1/items/notes", { note: `Note ${n}, which is long enough to be worth a summary of its own.` })
  await runDurableObjectAlarm(env.LIBRARIES.getByName(guestId))
  await vi.waitFor(async () => expect((await owner.json("/api/v1/admin/users")).find(({ id }: { id: string }) => id === guestId).aiToday).toBeGreaterThan(200))
  await new Promise((resolve) => setTimeout(resolve, 500))
  const summarized = async () => (await guest.json("/api/v1/items?limit=50")).items.filter(({ summary }: { summary: string | null }) => summary === "Short.").length
  const before = await summarized()
  expect(before).toBeGreaterThanOrEqual(2)
  expect(before).toBeLessThan(5)
  // It's not the allowance everyone shares that ran out.
  expect(await owner.json("/api/v1/admin/ai")).toMatchObject({ pausedUntil: null })

  await setLimits(owner, { aiLimit: null })
  await vi.waitFor(async () => expect(await summarized()).toBeGreaterThanOrEqual(5), { timeout: 8000 })
}, 30_000)
