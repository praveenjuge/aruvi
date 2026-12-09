import { api, describe, expect, test } from "../../support/test.ts"

const html = `<!doctype html><html><head><title>Members only</title></head><body><article>
  <h1>Members only</h1><p>Signed-in readers see the whole story here.</p>
  <p>The rest of the story goes on for a while, so there's enough here to read as an article.</p>
</article></body></html>`

describe("link health and other ways to read a page", () => {
  test("a page's HTML sent with the save is read instead of fetching it", api, async ({ person }) => {
    // Nothing answers at this address, so the text can only come from the HTML.
    const saved = await person.json("/api/v1/items/links", { method: "POST", body: { url: "https://members.invalid/story", html } })
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    const id = saved.body.item.id
    await expect.poll(async () => (await person.json(`/api/v1/items/${id}`)).body.fetchStatus).toBe("ok")
    const detail = (await person.json(`/api/v1/items/${id}`)).body
    expect(detail.content).toContain("Signed-in readers")
    expect(detail).toMatchObject({ title: "Members only", brokenAt: null, archiveUrl: null })
    expect((await person.json("/api/v1/items/links", { method: "POST", body: { url: "https://members.invalid/big", html: "x".repeat(5_000_001) } })).status).toBe(400)
  })

  test("is:broken is a filter, and Wayback refetches are logged without undo and only for links", api, async ({ person }) => {
    expect((await person.json("/api/v1/items?q=is:broken")).body.items).toEqual([])
    const link = await person.json("/api/v1/items/links", { method: "POST", body: { url: "https://gone.invalid/post", title: "Old post" } })
    const wayback = await person.json("/api/v1/items/refetch", { method: "POST", body: { ids: [link.body.item.id], from: "wayback" } })
    expect(wayback.body).toEqual({ activityId: null, summary: "Reading “Old post” from the Wayback Machine" })
    expect((await person.json("/api/v1/items/refetch", { method: "POST", body: { ids: [link.body.item.id], from: "elsewhere" } })).status).toBe(400)
    const note = await person.json("/api/v1/items/notes", { method: "POST", body: { note: "Just a note" } })
    expect((await person.json("/api/v1/items/refetch", { method: "POST", body: { ids: [note.body.item.id], from: "wayback" } })).status).toBe(400)
  })
})
