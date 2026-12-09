import { api, describe, expect, test } from "../../support/test.ts"

describe("highlights", () => {
  test("highlights a passage, notes it, lists it, finds it, and undoes it", api, async ({ person }) => {
    const saved = await person.json("/api/v1/items/notes", { method: "POST", body: { title: "Tides", note: "The moon pulls the oceans twice a day." } })
    const itemId = saved.body.item.id
    const made = await person.json("/api/v1/highlights", { method: "POST", body: { itemId, quote: "pulls the oceans", prefix: "The moon " } })
    expect(made.status, JSON.stringify(made.body)).toBe(200)
    expect(made.body.highlight).toMatchObject({ itemId, quote: "pulls the oceans", note: "" })
    const id = made.body.highlight.id

    const noted = await person.json(`/api/v1/highlights/${id}`, { method: "PATCH", body: { note: "Gravity at work" } })
    expect(noted.body.highlight.note).toBe("Gravity at work")
    expect((await person.json(`/api/v1/items/${itemId}`)).body.highlights).toEqual([expect.objectContaining({ id, note: "Gravity at work" })])
    expect((await person.json("/api/v1/items?q=gravity")).body.total).toBe(1)
    expect((await person.json("/api/v1/items?q=is:highlighted")).body.total).toBe(1)
    const list = await person.json(`/api/v1/highlights?item=${itemId}`)
    expect(list.body).toEqual({ highlights: [expect.objectContaining({ id, item: { title: "Tides", url: null, type: "note" } })], nextOffset: null })

    const removed = await person.json(`/api/v1/highlights/${id}`, { method: "DELETE" })
    expect(removed.status).toBe(200)
    expect((await person.json("/api/v1/highlights")).body.highlights).toEqual([])
    await person.json(`/api/v1/activity/${removed.body.activityId}/undo`, { method: "POST" })
    expect((await person.json("/api/v1/highlights")).body.highlights).toHaveLength(1)

    const missing = await person.json("/api/v1/highlights", { method: "POST", body: { itemId: "nope", quote: "x" } })
    expect(missing.status).toBe(404)
  })
})
