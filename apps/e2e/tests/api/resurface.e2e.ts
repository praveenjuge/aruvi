import { api, describe, expect, test } from "../../support/test.ts"

describe("reminders and shuffle", () => {
  test("a reminder is set, found with is:reminder, and cleared, each as a change that can be undone", api, async ({ person }) => {
    const saved = await person.json("/api/v1/items/notes", { method: "POST", body: { note: "Call the bank" } })
    const id = saved.body.item.id
    const at = Date.now() + 7 * 24 * 60 * 60 * 1000
    const set = await person.json(`/api/v1/items/${id}`, { method: "PATCH", body: { remindAt: at } })
    expect(set.status, JSON.stringify(set.body)).toBe(200)
    expect(set.body.item.remindAt).toBe(at)
    expect(set.body.change.summary).toBe("Set a reminder for “Call the bank”")
    expect((await person.json("/api/v1/items?q=is:reminder")).body.items.map((item: { id: string }) => item.id)).toEqual([id])
    expect((await person.json(`/api/v1/items/${id}`, { method: "PATCH", body: { remindAt: -5 } })).status).toBe(400)

    await person.json(`/api/v1/activity/${set.body.change.activityId}/undo`, { method: "POST" })
    expect((await person.json(`/api/v1/items/${id}`)).body.remindAt).toBeNull()
    const bulk = await person.json("/api/v1/items/bulk", { method: "POST", body: { ids: [id], remindAt: at } })
    expect(bulk.body.summary).toBe("Set a reminder for “Call the bank”")
    const cleared = await person.json(`/api/v1/items/${id}`, { method: "PATCH", body: { remindAt: null } })
    expect(cleared.body.item.remindAt).toBeNull()
  })

  test("shuffle only offers saves older than two weeks, and keep checks the items are yours", api, async ({ person }) => {
    await person.json("/api/v1/items/notes", { method: "POST", body: { note: "Fresh" } })
    expect((await person.json("/api/v1/items/shuffle")).body).toEqual({ items: [], left: 0 })
    expect((await person.json("/api/v1/items/keep", { method: "POST", body: { ids: ["00000000-0000-0000-0000-000000000000"] } })).status).toBe(404)
    const random = await person.json("/api/v1/highlights?order=random&limit=1")
    expect(random.body).toEqual({ highlights: [], nextOffset: null })
  })
})
