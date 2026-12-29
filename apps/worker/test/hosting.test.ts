import { abortAllDurableObjects, runInDurableObject } from "cloudflare:test"
import { env } from "cloudflare:workers"
import { beforeAll, expect, it, vi } from "vitest"
import { version } from "../../../package.json"
import { password, setupPassword, visitor } from "./visitor.ts"

const DAY = 86_400_000
const library = () => env.ARUVI.getByName("library")
const owner = visitor("https://aruvi.someone.workers.dev")
const hosting = () => owner.json("/api/v1/admin/hosting")
const goBack = (to: unknown) => owner.send("/api/v1/admin/hosting/go-back", { to })
const ageAccounts = (days: number) =>
  runInDurableObject(library(), (_, state) => void state.storage.sql.exec("UPDATE user SET createdAt = ?", new Date(Date.now() - days * DAY).toISOString()))

/** Stands in for Cloudflare's history of the database, which its local runtime doesn't keep. */
const restored = vi.fn(async (bookmark: string) => `before ${bookmark}`)
const withHistory = () =>
  runInDurableObject(library(), (_, state) => {
    for (const [name, value] of Object.entries({
      getCurrentBookmark: async () => "now",
      getBookmarkForTime: async (time: number) => `at ${time}`,
      onNextSessionRestoreBookmark: restored
    })) Object.defineProperty(state.storage, name, { value, configurable: true })
  })

beforeAll(async () => {
  await withHistory()
  expect((await owner.send("/api/auth/sign-up/email", { email: "owner@example.com", password, setupPassword })).status).toBe(200)
})

it("shows what's used of the account's limits, to the admin only", async () => {
  await owner.send("/api/v1/items/notes", { note: "Counted" })
  const status = await hosting()
  expect(status).toMatchObject({ paid: false, database: { limit: 1e9 }, writes: { limit: 100_000 }, ai: { used: 0, limit: 10_000 }, restore: { updates: [], wentBackAt: null } })
  expect(status.database.used).toBeGreaterThan(100_000)
  expect(status.writes.used).toBeGreaterThan(20)
  expect(status.resetsAt % DAY).toBe(0)
  expect((await visitor("https://aruvi.someone.workers.dev").fetch("/api/v1/admin/hosting")).status).toBe(401)
})

it("lifts the daily limit on writing once the admin says the plan is paid, for good", async () => {
  const setPaid = (paid: boolean) => owner.fetch("/api/v1/admin/hosting", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ paid }) })
  const importLink = async (n: number) => {
    const form = new FormData()
    form.set("file", new File([`https://example.com/paid-${n}`], "links.txt"))
    return (await owner.fetch("/api/v1/items/import", { method: "POST", body: form })).json() as Promise<any>
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("Gone", { status: 404 }))
  await abortAllDurableObjects()
  await runInDurableObject(library(), (_, state) => state.storage.put("rows-written", { day: Math.floor(Date.now() / DAY), rows: 90_000 }))
  expect(await importLink(1)).toMatchObject({ imported: 0, later: 1 })
  expect(await (await setPaid(true)).json()).toMatchObject({ paid: true, database: { limit: 1e10 } })
  expect(await importLink(2)).toMatchObject({ imported: 1, later: 0 })
  await abortAllDurableObjects()
  expect(await hosting()).toMatchObject({ paid: true })
  vi.restoreAllMocks()
})

it("goes back to a time since the first account, starts again, and can undo it", async () => {
  await abortAllDurableObjects()
  await withHistory()
  await ageAccounts(3)
  for (const [to, message] of [
    [Date.now() - 4 * DAY, "can't go back that far"],
    [Date.now() + DAY, "in the past"],
    ["undo", "nothing to undo"]
  ]) {
    const refused = await goBack(to)
    expect(refused.status).toBe(400)
    expect(await refused.text()).toContain(message)
  }
  expect(restored).not.toHaveBeenCalled()

  const yesterday = Date.now() - DAY
  expect((await goBack(yesterday)).status).toBe(204)
  expect(restored).toHaveBeenLastCalledWith(`at ${yesterday}`)
  // Cloudflare restores when the object starts again, so it has to stop.
  await vi.waitFor(async () => expect(await runInDurableObject(library(), (_, state) => Object.hasOwn(state.storage, "getBookmarkForTime"))).toBe(false), { timeout: 4000 })
  await withHistory()
  expect((await hosting()).restore.wentBackAt).toBeGreaterThan(yesterday)
  expect((await goBack("undo")).status).toBe(204)
  expect(restored).toHaveBeenLastCalledWith(`before at ${yesterday}`)
})

it("notes where the database stood before each update, to go back to exactly", async () => {
  await abortAllDurableObjects()
  await withHistory()
  await runInDurableObject(library(), (_, state) => state.storage.put("updates", [{ at: 1, from: null, to: "0.0.1", bookmark: "gone" }]))
  const { restore: { updates } } = await hosting()
  expect(updates).toEqual([{ at: expect.any(Number), version: "0.0.1" }])
  expect(await runInDurableObject(library(), (_, state) => state.storage.get("updates"))).toEqual([{ at: updates[0].at, from: "0.0.1", to: version, bookmark: "now" }])
  await goBack(updates[0].at)
  expect(restored).toHaveBeenLastCalledWith("now")
})
