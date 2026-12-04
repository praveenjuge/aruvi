import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { type Client, makeTestApp } from "./harness.ts"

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
    const saved = await me.json("/api/v1/items/links", {
      method: "POST",
      body: { url: "http://127.0.0.1:9/recipes/dosa", note: "crispy", tags: ["Food"] }
    })
    expect(saved.status).toBe(200)
    expect(saved.body.item).toMatchObject({ type: "link", note: "crispy", tags: [{ name: "food", addedBy: "person" }] })
    const id = saved.body.item.id

    const again = await me.json("/api/v1/items/links", { method: "POST", body: { url: "127.0.0.1:9/recipes/dosa/" } })
    expect(again.body).toMatchObject({ merged: true, item: { id } })

    expect((await me.json("/api/v1/items?q=tag:food")).body.total).toBe(1)
    expect((await me.json("/api/v1/items?q=crispy")).body.items[0].id).toBe(id)

    const folder = await me.json("/api/v1/folders", { method: "POST", body: { name: "Kitchen" } })
    const moved = await me.json("/api/v1/items/bulk", { method: "POST", body: { ids: [id], folderId: folder.body.folder.id } })
    expect(moved.body.summary).toContain("Kitchen")
    expect((await me.json(`/api/v1/items?folder=${folder.body.folder.id}`)).body.total).toBe(1)

    const trashed = await me.json("/api/v1/items/trash", { method: "POST", body: { ids: [id] } })
    expect((await me.json("/api/v1/items")).body.total).toBe(0)
    expect((await me.json("/api/v1/items?state=trashed")).body.total).toBe(1)
    await me.json(`/api/v1/activity/${trashed.body.activityId}/undo`, { method: "POST" })
    expect((await me.json(`/api/v1/items/${id}`)).body.state).toBe("active")

    const log = await me.json("/api/v1/activity")
    expect(log.body.entries.map((e: { action: string }) => e.action)).toEqual(["undo", "trash", "update", "create-folder", "merge", "save"])
  })

  it("explains bad input", async () => {
    const bad = await me.json("/api/v1/items/links", { method: "POST", body: { url: "not a url" } })
    expect(bad.status).toBe(400)
    expect(bad.body.message).toBe("That doesn't look like a web address.")
    expect((await me.json("/api/v1/items/missing")).status).toBe(404)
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
    const note = await me.json("/api/v1/items/notes", { method: "POST", body: { note: "mine" } })
    const other = app.client()
    await other.signUp("other@aruvi.test")
    expect((await other.json(`/api/v1/items/${note.body.item.id}`)).status).toBe(404)
    expect((await other.json("/api/v1/items")).body.total).toBe(0)
    expect((await app.client().fetch("/api/v1/events")).status).toBe(401)
  })
})
