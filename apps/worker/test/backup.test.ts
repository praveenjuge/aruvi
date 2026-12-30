import { abortAllDurableObjects, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test"
import { env } from "cloudflare:workers"
import { beforeAll, expect, it } from "vitest"
import { backUp, libraryBackups } from "../src/Backup.ts"
import { accounts, password, setUp, visitor } from "./visitor.ts"

let ownerId: string
const folder = () => libraryBackups(ownerId)
const library = () => env.LIBRARIES.getByName(ownerId)
const owner = visitor("https://aruvi.someone.workers.dev")
const make = async () => {
  // The library may have made today's already.
  for (const { key } of await copies()) await env.FILES.delete(key)
  await runInDurableObject(library(), (_, state) => backUp(state.storage, env.FILES, folder()))
}
const copies = async () => (await env.FILES.list({ prefix: folder() })).objects
/** Everything in the database, but not how it's laid out. */
const everything = () =>
  runInDurableObject(library(), (_, state) => {
    const { sql } = state.storage
    const tables = sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%' AND substr(name, 1, 4) != '_cf_' AND name NOT LIKE 'items_fts_%' AND name NOT IN ('session', 'effect_queue') ORDER BY name")
    return tables.toArray().map(({ name }) => [name, sql.exec(`SELECT rowid, * FROM ${name} ORDER BY rowid`).toArray()])
  })
/** What's left when the Worker was deleted and a new one got the same bucket. */
const loseDatabase = async () => {
  await runInDurableObject(library(), async (_, state) => {
    await state.storage.deleteAlarm()
    await state.storage.deleteAll()
  })
  await abortAllDurableObjects()
}

let id: string
beforeAll(async () => {
  ownerId = await setUp(owner)
  id = (await (await owner.send("/api/v1/items/notes", { note: "The monsoon came late — “ஜூன்” 🌧️", tags: ["weather"] })).json() as any).item.id
  await runInDurableObject(library(), (_, state) => {
    state.storage.sql.exec("INSERT INTO chunks (item_id, user_id, model, embedding) SELECT id, user_id, 'm', ? FROM items", new Uint8Array([0, 1, 254, 255]).buffer)
    // More than one batch to read, and one part to upload.
    const noise = () => crypto.getRandomValues(new Uint8Array(48_000)).reduce((text, byte) => text + String.fromCharCode(0x4e00 + byte), "")
    for (let i = 0; i < 130; i++) state.storage.sql.exec("INSERT INTO activity (id, user_id, action, summary, source, actor_kind, created_at) VALUES (?, 'u', 'save', ?, 'web', 'person', ?)", `big-${i}`, noise(), i)
  })
})

it("starts from the latest copy when the database is gone, with every row and a working search", async () => {
  await make()
  const [copy] = await copies()
  expect(copy!.size).toBeGreaterThan(5 * 1024 * 1024)
  const before = await everything()
  await loseDatabase()

  expect((await owner.json(`/api/v1/items/${id}`)).tags).toMatchObject([{ name: "weather" }])
  expect(await everything()).toEqual(before)
  expect((await owner.json("/api/v1/items?q=monsoon")).total).toBe(1)
  const again = visitor("https://aruvi.someone.workers.dev", "203.0.113.8")
  expect((await again.send("/api/auth/sign-in/email", { email: "owner@example.com", password })).status).toBe(200)
}, 30_000)

it("starts over when loading stopped halfway", async () => {
  await loseDatabase()
  await runInDurableObject(library(), async (_, state) => {
    await state.storage.put("loading-backup", true)
    state.storage.sql.exec("CREATE TABLE items (half TEXT)")
  })
  await abortAllDurableObjects()
  expect((await owner.json(`/api/v1/items/${id}`)).id).toBe(id)
}, 30_000)

it("leaves out rows whose owner went while the copy was made", async () => {
  await runInDurableObject(library(), (_, state) => {
    state.storage.sql.exec("PRAGMA foreign_keys = OFF")
    state.storage.sql.exec("INSERT INTO chunks (item_id, user_id, model, embedding) VALUES ('gone', 'u', 'm', x'00')")
  })
  await make()
  await loseDatabase()
  await owner.json(`/api/v1/items/${id}`)
  expect(await runInDurableObject(library(), (_, state) => state.storage.sql.exec("SELECT item_id FROM chunks").toArray())).toEqual([{ item_id: id }])
  // From here on it's as strict as ever.
  await expect(runInDurableObject(library(), (_, state) => void state.storage.sql.exec("INSERT INTO chunks (item_id, user_id, model, embedding) VALUES ('gone', 'u', 'm', x'00')"))).rejects.toThrow("FOREIGN KEY")
}, 30_000)

it("lets go of a copy that can't be read back, and keeps the older ones", async () => {
  for (const { key } of await copies()) await env.FILES.delete(key)
  for (let day = 10; day < 20; day++) await env.FILES.put(`${folder()}2020-01-${day}.jsonl.gz`, "old")
  /** Loses the end of what's written. */
  const broken = new Proxy(env.FILES, {
    get: (files, name) => {
      if (name === "createMultipartUpload") {
        return async (key: string) => ({
          uploadPart: async (partNumber: number) => ({ partNumber, etag: "x" }),
          complete: () => files.put(key, "half"),
          abort: async () => {}
        })
      }
      if (name === "put") return (key: string, bytes: Uint8Array) => files.put(key, bytes.slice(0, bytes.byteLength / 2))
      const value = Reflect.get(files, name, files)
      return typeof value === "function" ? value.bind(files) : value
    }
  })
  await expect(runInDurableObject(library(), (_, state) => backUp(state.storage, broken, folder()).catch((error: Error) => { throw new Error(error.message) }))).rejects.toThrow("isn't what was written")
  expect(await copies()).toHaveLength(10)
}, 30_000)

it("makes one a day by itself, and keeps the newest seven", async () => {
  for (const { key } of await copies()) await env.FILES.delete(key)
  for (let day = 10; day < 20; day++) await env.FILES.put(`${folder()}2020-01-${day}.jsonl.gz`, "old")
  await abortAllDurableObjects()
  // Yesterday's changes are due for a copy.
  await runInDurableObject(library(), (_, state) => state.storage.put("changed-at", Date.now() - 25 * 60 * 60_000))
  await runInDurableObject(accounts(), (_, state) => state.storage.put("changed-at", Date.now() - 25 * 60 * 60_000))
  await owner.json("/api/v1/items")
  await owner.send("/api/v1/items/notes", { note: "Has the alarm set" })
  await runDurableObjectAlarm(library())
  await runDurableObjectAlarm(accounts())
  // What's more than a year old is let go of after a copy with it is made.
  expect(await runInDurableObject(library(), (_, state) => state.storage.sql.exec("SELECT COUNT(*) AS n FROM activity WHERE id LIKE 'big-%'").one())).toEqual({ n: 0 })
  expect((await owner.json("/api/v1/activity")).entries.length).toBeGreaterThan(0)
  expect((await owner.json("/api/v1/admin/hosting")).backedUpAt).toBeGreaterThan(Date.now() - 60_000)
  const kept = (await copies()).map(({ key }) => key.slice(folder().length, folder().length + 10))
  expect(kept).toEqual(["2020-01-14", "2020-01-15", "2020-01-16", "2020-01-17", "2020-01-18", "2020-01-19", new Date().toISOString().slice(0, 10)])
  const made = (await copies()).at(-1)!.uploaded
  await runInDurableObject(library(), (_, state) => backUp(state.storage, env.FILES, folder()))
  expect((await copies()).at(-1)!.uploaded).toEqual(made)
}, 30_000)
