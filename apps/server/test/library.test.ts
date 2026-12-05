import { Effect } from "effect"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { type Client, makeTestApp, run } from "./harness.ts"

describe("library API", () => {
  let app: ReturnType<typeof makeTestApp>
  let me: Client
  beforeEach(async () => {
    app = makeTestApp()
    me = app.client()
    await me.signUp("me@aruvi.test")
  })
  afterEach(() => app.close())

  it("saves, finds, edits, trashes and undoes", async () => {
    const saved = await run(me.api.items.saveLink({ payload: { url: "http://127.0.0.1:9/recipes/dosa", note: "crispy", tags: ["Food"] } }))
    expect(saved.item).toMatchObject({ type: "link", note: "crispy", tags: [{ name: "food", addedBy: "person" }] })
    const id = saved.item.id

    const again = await run(me.api.items.saveLink({ payload: { url: "127.0.0.1:9/recipes/dosa/" } }))
    expect(again).toMatchObject({ merged: true, item: { id } })

    const search = (query: { q?: string; folder?: string; state?: "trashed" }) => run(me.api.items.search({ query }))
    expect((await search({ q: "tag:food" })).total).toBe(1)
    expect((await search({ q: "crispy" })).items[0]?.id).toBe(id)

    const { folder } = await run(me.api.folders.create({ payload: { name: "Kitchen" } }))
    const moved = await run(me.api.items.bulk({ payload: { ids: [id], folderId: folder.id } }))
    expect(moved.summary).toContain("Kitchen")
    expect((await search({ folder: folder.id })).total).toBe(1)

    const trashed = await run(me.api.items.trash({ payload: { ids: [id] } }))
    expect((await search({})).total).toBe(0)
    expect((await search({ state: "trashed" })).total).toBe(1)
    await run(me.api.activity.undo({ params: { id: trashed.activityId! } }))
    expect((await run(me.api.items.get({ params: { id } }))).state).toBe("active")

    const log = await run(me.api.activity.list({ query: {} }))
    expect(log.entries.map((e) => e.action)).toEqual(["undo", "trash", "update", "create-folder", "merge", "save"])
  })

  it("explains bad input", async () => {
    const bad = await run(Effect.flip(me.api.items.saveLink({ payload: { url: "not a url" } })))
    expect(bad).toMatchObject({ _tag: "BadRequest", message: "That doesn't look like a web address." })
    expect((await run(Effect.flip(me.api.items.get({ params: { id: "missing" } }))))._tag).toBe("NotFound")
    // A body the typed client can't send: the server still answers with a 400.
    expect((await me.json("/api/v1/items/links", { method: "POST", body: {} })).status).toBe(400)
  })

  it("streams changes to the owner's open tabs", async () => {
    const response = await me.fetch("/api/v1/events")
    expect(response.headers.get("content-type")).toContain("text/event-stream")
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    let received = ""
    const read = (async () => {
      while (!received.includes("event: change")) {
        const { value, done } = await reader.read()
        if (done) break
        received += decoder.decode(value)
      }
    })()
    await me.json("/api/v1/items/notes", { method: "POST", body: { note: "hello" } })
    await Promise.race([read, new Promise((resolve) => setTimeout(resolve, 2000))])
    await reader.cancel()
    expect(received).toContain('"kind":"items"')
  })

  it("keeps libraries apart", async () => {
    const { item } = await run(me.api.items.saveNote({ payload: { note: "mine" } }))
    const other = app.client()
    await other.signUp("other@aruvi.test")
    expect((await run(Effect.flip(other.api.items.get({ params: { id: item.id } }))))._tag).toBe("NotFound")
    expect((await run(other.api.items.search({ query: {} }))).total).toBe(0)
    expect((await app.client().fetch("/api/v1/events")).status).toBe(401)
  })
})
