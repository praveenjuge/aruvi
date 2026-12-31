import { makeAllowance } from "@aruvi/core/Platform"
import { abortAllDurableObjects, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test"
import { env } from "cloudflare:workers"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { setUp, staysQuiet, visitor } from "./visitor.ts"

const MINUTE = 60_000
let ownerId: string
const library = () => env.LIBRARIES.getByName(ownerId)
/** None is set for a moment while the library works out the next one. */
const alarm = () =>
  vi.waitFor(async () => {
    const at = await runInDurableObject(library(), (_, state) => state.storage.getAlarm())
    if (at === null) throw new Error("No alarm is set.")
    return at
  })
const exec = (sql: string, ...values: Array<unknown>) =>
  runInDurableObject(library(), (_, state) => state.storage.sql.exec(sql, ...values).toArray())

const owner = visitor("https://aruvi.someone.workers.dev")
const saveLink = async (url: string) => (await (await owner.send("/api/v1/items/links", { url })).json() as any).item.id as string
const statusOf = async (id: string) => (await exec("SELECT fetch_status FROM item_content WHERE item_id = ?", id))[0]?.["fetch_status"]

beforeAll(async () => {
  ownerId = await setUp(owner)
})
afterEach(() => vi.restoreAllMocks())

describe("while nobody is there", () => {
  it("reads a saved page that was left when Cloudflare put the library to sleep", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("Busy", { status: 503 }))
    const id = await saveLink("https://example.com/monsoon")
    await vi.waitFor(async () => expect(await exec("SELECT attempts FROM effect_queue WHERE state = 'pending' AND acquired_at IS NULL")).toEqual([{ attempts: 1 }]))
    await vi.waitFor(async () => expect(await alarm()).toBeLessThan(Date.now() + MINUTE))

    await abortAllDurableObjects()
    await exec("UPDATE effect_queue SET visible_at = datetime('now', '-1 second') WHERE state = 'pending'")
    fetch.mockImplementation(async () =>
      new Response("<title>Monsoon</title><article><p>The first rain came in June, a week late, and stayed for a month.</p></article>", { headers: { "content-type": "text/html" } }))
    expect(await runDurableObjectAlarm(library())).toBe(true)
    await vi.waitFor(async () => expect(await statusOf(id)).toBe("ok"))
  })

  it("leaves the queue alone between alarms", async () => {
    await runDurableObjectAlarm(library())
    const fetched = () => exec("SELECT state, attempts FROM effect_queue WHERE queue_name = 'fetch-link'")
    await exec("UPDATE effect_queue SET state = 'pending', attempts = 0, visible_at = datetime('now', '-1 second') WHERE queue_name = 'fetch-link'")
    await staysQuiet(6000)
    expect(await fetched()).toEqual([{ state: "pending", attempts: 0 }])
    await runDurableObjectAlarm(library())
    expect(await fetched()).toEqual([{ state: "completed", attempts: 1 }])
  }, 15_000)

  it("goes on filling the search index as soon as someone opens the app, not the next day", async () => {
    await exec("INSERT INTO search_unfilled (id, below) VALUES (1, 1000)")
    await exec("DELETE FROM items_fts WHERE rowid > 1")
    await runInDurableObject(library(), (_, state) => state.storage.deleteAlarm())
    await abortAllDurableObjects()
    await owner.json("/api/v1/items")
    await vi.waitFor(async () => expect(await exec("SELECT * FROM search_unfilled")).toEqual([]), { timeout: 4000 })
  })

  it("then sleeps until the next hourly round, or a reminder before it", async () => {
    await runDurableObjectAlarm(library())
    const round = await alarm()
    expect(round).toBeGreaterThan(Date.now() + 55 * MINUTE)

    const { items: [item] } = await owner.json("/api/v1/items")
    const remindAt = Date.now() + 10 * MINUTE
    expect((await owner.send("/api/v1/items/bulk", { ids: [item.id], remindAt })).status).toBe(200)
    await vi.waitFor(async () => expect(await alarm()).toBe(remindAt))

    await exec("UPDATE items SET remind_at = ? WHERE id = ?", Date.now() - 1, item.id)
    await abortAllDurableObjects()
    await runDurableObjectAlarm(library())
    expect(await exec("SELECT remind_at FROM items WHERE id = ?", item.id)).toEqual([{ remind_at: null }])
  })
})

describe("requests to other sites", () => {
  it("from the library keep to the allowance, and a refused one is made in the next turn", async () => {
    let refusals = 1
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      if (refusals-- > 0) throw new Error("Too many subrequests by single Worker invocation.")
      return new Response("<title>Later</title><article><p>It was read once there was room for another request, a turn later.</p></article>", { headers: { "content-type": "text/html" } })
    })
    const id = await saveLink("https://example.com/later")
    await vi.waitFor(async () => expect(await statusOf(id)).toBe("ok"), { timeout: 4000 })
    expect(await exec("SELECT attempts FROM effect_queue WHERE id = ?", `fetch:${id}`)).toEqual([{ attempts: 1 }])
  })

  const site = (perTurn: number) => {
    let left = perTurn
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      if (left-- <= 0) throw new Error("Too many subrequests by single Worker invocation.")
      return new Response("ok")
    })
    return { fetch, nextTurn: () => left = perTurn }
  }

  it("wait for the next turn once Cloudflare's allowance is used up", async () => {
    const { fetch } = site(1000)
    const askForTurn = vi.fn()
    const allowance = makeAllowance(askForTurn, () => false)
    const requests = Array.from({ length: 60 }, () => allowance.fetch("https://example.com"))
    await vi.waitFor(() => expect(askForTurn).toHaveBeenCalled())
    expect(fetch).toHaveBeenCalledTimes(45)
    expect(allowance.isSpent()).toBe(true)
    allowance.refill()
    expect((await Promise.all(requests)).every((response) => response.ok)).toBe(true)
  })

  it("are asked again when Cloudflare allows fewer than its plan says", async () => {
    const { nextTurn } = site(10)
    const allowance = makeAllowance(() => setTimeout(() => {
      nextTurn()
      allowance.refill()
    }), () => false)
    const responses = await Promise.all(Array.from({ length: 25 }, () => allowance.fetch("https://example.com")))
    expect(responses.every((response) => response.ok)).toBe(true)
  })

  it("fail as usual for any other reason", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Network connection lost."))
    await expect(makeAllowance(() => {}, () => false).fetch("https://example.com")).rejects.toThrow("Network connection lost.")
  })

  it("waits longer each time a shift breaks, and starts over once one works", async () => {
    const wait = async () => {
      await runInDurableObject(library(), (_, state) => state.storage.setAlarm(Date.now() + MINUTE))
      await runDurableObjectAlarm(library())
      return Math.round((await alarm() - Date.now()) / MINUTE)
    }
    vi.spyOn(console, "error").mockImplementation(() => {})
    await exec("ALTER TABLE effect_queue RENAME TO queue_away")
    // An alarm that something earlier left can break a shift of its own, so the count starts after it.
    await wait()
    await runInDurableObject(library(), (_, state) => state.storage.delete("broken-shifts"))
    const waits: Array<number> = []
    for (let n = 0; n < 8; n++) waits.push(await wait())
    await exec("ALTER TABLE queue_away RENAME TO effect_queue")
    expect(waits).toEqual([5, 10, 20, 40, 80, 160, 320, 360])
    await wait()
    await exec("ALTER TABLE effect_queue RENAME TO queue_away")
    const next = await wait()
    await exec("ALTER TABLE queue_away RENAME TO effect_queue")
    expect(next).toBe(5)
    await runDurableObjectAlarm(library())
  }, 60_000)

  it("never reads a whole library to find out what's due", async () => {
    await runDurableObjectAlarm(library())
    const asked = new Set<string>()
    await runInDurableObject(library(), async (instance, state) => {
      const { sql } = state.storage
      const unwatched = sql.exec.bind(sql)
      Object.defineProperty(sql, "exec", { configurable: true, value: (query: string, ...values: Array<unknown>) => (asked.add(query), unwatched(query, ...values)) })
      const now = Date.now
      vi.spyOn(Date, "now").mockImplementation(() => now() + 180 * MINUTE)
      await (instance as unknown as { alarm: () => Promise<void> }).alarm()
      Object.defineProperty(sql, "exec", { configurable: true, value: unwatched })
    })
    expect(asked.size).toBeGreaterThan(5)
    const plans = await Promise.all([...asked].filter((query) => /^\s*(SELECT|UPDATE|DELETE|WITH)/i.test(query)).map(async (query) => ({
      query: query.replace(/\s+/g, " ").trim(),
      steps: (await exec(`EXPLAIN QUERY PLAN ${query}`, ...Array.from({ length: (query.match(/\?/g) ?? []).length }, () => 1))).map((row) => row["detail"] as string)
    })))
    // These grow with the library, so going over one costs rows every hour.
    const whole = /^SCAN (items|item_content|items_fts|item_tags|item_vectors|files|activity|feed_entries|effect_queue|[icf])\b(?!.*USING)/
    expect(plans.filter(({ steps }) => steps.some((step) => whole.test(step)))).toEqual([])
  }, 30_000)
})

describe("near the free plan's daily limit on writing", () => {
  const today = () => Math.floor(Date.now() / (24 * 60 * MINUTE))
  const count = () => runInDurableObject(library(), (_, state) => state.storage.get<{ rows: number }>("rows-written"))
  const havingWritten = async (rows: number) => {
    // Stopped first, or it would save its own count over this one.
    await abortAllDurableObjects()
    await runInDurableObject(library(), async (_, state) => {
      await state.storage.put("rows-written", { day: today(), rows })
      await state.storage.setAlarm(Date.now() + 60 * MINUTE)
    })
  }
  const importLinks = async (n: number, from = 0) => {
    const form = new FormData()
    form.set("file", new File([Array.from({ length: n }, (_, i) => `https://example.com/page-${from + i}`).join("\n")], "links.txt"))
    return (await owner.fetch("/api/v1/items/import", { method: "POST", body: form })).json() as Promise<any>
  }
  const saved = async () => (await exec("SELECT COUNT(*) AS n FROM items WHERE url LIKE '%/page-%'"))[0]!["n"]

  it("a large import takes what fits, and carries on the next day", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("Gone", { status: 404 }))
    await havingWritten(67_500)
    const result = await importLinks(1200)
    expect(result).toMatchObject({ later: 1200 - result.imported, change: { summary: `Imported ${result.imported} links; ${result.later} more links will follow by themselves, some each day` } })
    expect(result.imported).toBeGreaterThan(450)
    expect(result.imported).toBeLessThanOrEqual(500)
    expect(await saved()).toBe(result.imported)

    await havingWritten(0)
    expect(await runDurableObjectAlarm(library())).toBe(true)
    await vi.waitFor(async () => expect(await saved()).toBe(1200), { timeout: 20_000 })
    expect(await exec("SELECT * FROM import_parts")).toEqual([])
  }, 40_000)

  it("counts what it writes, and an imported link stays within its estimate", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}))
    await havingWritten(40_000)
    expect(await importLinks(400, 5000)).toMatchObject({ imported: 400, later: 0 })
    await staysQuiet()
    const perLink = ((await count())!.rows - 40_000) / 400
    expect(perLink).toBeGreaterThan(10)
    expect(perLink).toBeLessThan(25)
  })

  it("leaves jobs for the next day once background work's share is used up", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("Gone", { status: 404 }))
    await havingWritten(80_000)
    const id = await saveLink("https://example.com/tomorrow")
    expect(await runDurableObjectAlarm(library())).toBe(true)
    await staysQuiet()
    expect(fetch).not.toHaveBeenCalled()
    expect(await statusOf(id)).toBe("pending")
    expect(await alarm()).toBeLessThanOrEqual((today() + 1) * 24 * 60 * MINUTE)
  })

  it("carries on with a large import within a minute after a move to the paid plan", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("Gone", { status: 404 }))
    await havingWritten(67_500)
    expect((await importLinks(1200, 10_000)).later).toBeGreaterThan(600)
    const setPaid = (paid: boolean) =>
      owner.fetch("/api/v1/admin/hosting", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ paid }) })
    // Leaves only the rest of the import to wait for, once the first alarm after a start is over.
    await exec("DELETE FROM effect_queue")
    await runDurableObjectAlarm(library())
    await vi.waitFor(async () => expect(await alarm()).toBeGreaterThan(Date.now() + 2 * MINUTE))
    expect((await setPaid(true)).status).toBe(200)
    await vi.waitFor(async () => expect(await alarm()).toBeLessThanOrEqual(Date.now() + MINUTE))
    await abortAllDurableObjects()
    await runDurableObjectAlarm(library())
    await vi.waitFor(async () => expect(await exec("SELECT * FROM import_parts")).toEqual([]), { timeout: 20_000 })
  }, 60_000)
})
