import { abortAllDurableObjects, runInDurableObject } from "cloudflare:test"
import { env } from "cloudflare:workers"
import { beforeAll, expect, it, vi } from "vitest"
import { setUp, visitor } from "./visitor.ts"

const DAY = 86_400_000
const library = () => env.LIBRARIES.getByName(ownerId)
const owner = visitor("https://aruvi.someone.workers.dev")
const hosting = () => owner.json("/api/v1/admin/hosting")
let ownerId: string
beforeAll(async () => {
  ownerId = await setUp(owner)
})

it("shows what's used of the account's limits, to the admin only", async () => {
  await owner.send("/api/v1/items/notes", { note: "Counted" })
  const status = await hosting()
  expect(status).toMatchObject({ paid: false, database: { limit: 5e9 }, writes: { limit: 100_000 }, ai: { used: 0, limit: 10_000 } })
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
  expect(await (await setPaid(true)).json()).toMatchObject({ paid: true, database: { limit: null } })
  expect(await importLink(2)).toMatchObject({ imported: 1, later: 0 })
  await abortAllDurableObjects()
  expect(await hosting()).toMatchObject({ paid: true })
  vi.restoreAllMocks()
})
