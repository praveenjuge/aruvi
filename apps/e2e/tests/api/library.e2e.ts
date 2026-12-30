import { png, signUp, upload, visitor } from "../../support/aruvi.ts"
import { api, describe, expect, test } from "../../support/test.ts"

describe("library API", () => {
  test("saves, finds, files, trashes and undoes, logging every change", api, async ({ person: me }) => {
    const saved = await me.json("/api/v1/items/links", { method: "POST", body: { url: "http://127.0.0.1:9/recipes/dosa", note: "crispy", tags: ["Food"] } })
    expect(saved.status).toBe(200)
    expect(saved.body.item).toMatchObject({ type: "link", note: "crispy", tags: [{ name: "food", addedBy: "person" }] })
    const id = saved.body.item.id

    // The same address, written another way, merges into the saved item.
    const again = await me.json("/api/v1/items/links", { method: "POST", body: { url: "127.0.0.1:9/recipes/dosa/" } })
    expect(again.body).toMatchObject({ merged: true, item: { id } })

    // Checking first finds it too, and an unsaved address finds nothing.
    const find = async (url: string) => (await me.json(`/api/v1/items/links?${new URLSearchParams({ url })}`)).body
    expect((await find("http://127.0.0.1:9/recipes/dosa?utm_source=feed")).item).toMatchObject({ id })
    expect((await find("http://127.0.0.1:9/recipes/idli")).item).toBeNull()

    const search = async (query: Record<string, string>) => (await me.json(`/api/v1/items?${new URLSearchParams(query)}`)).body
    expect((await search({ q: "tag:food" })).total).toBe(1)
    expect((await search({ q: "crispy" })).items[0].id).toBe(id)

    const { body: { folder } } = await me.json("/api/v1/folders", { method: "POST", body: { name: "Kitchen" } })
    const moved = await me.json("/api/v1/items/bulk", { method: "POST", body: { ids: [id], folderId: folder.id } })
    expect(moved.body.summary).toContain("Kitchen")
    expect((await search({ folder: folder.id })).total).toBe(1)

    const trashed = await me.json("/api/v1/items/trash", { method: "POST", body: { ids: [id] } })
    expect((await search({})).total).toBe(0)
    expect((await search({ state: "trashed" })).total).toBe(1)
    await me.json(`/api/v1/activity/${trashed.body.activityId}/undo`, { method: "POST" })
    expect((await me.json(`/api/v1/items/${id}`)).body.state).toBe("active")

    const log = await me.json("/api/v1/activity")
    expect(log.body.entries.map((entry: { action: string }) => entry.action)).toEqual(["trash", "update", "create-folder", "merge", "save", "sign-in"])
    expect(log.body.entries[0]).toMatchObject({ canUndo: false, canRedo: true })
    await me.json(`/api/v1/activity/${trashed.body.activityId}/redo`, { method: "POST" })
    expect((await me.json(`/api/v1/items/${id}`)).body.state).toBe("trashed")
  })

  test("explains bad input", api, async ({ person: me }) => {
    const bad = await me.json("/api/v1/items/links", { method: "POST", body: { url: "not a url" } })
    expect(bad).toMatchObject({ status: 400, body: { message: "That doesn't look like a web address." } })
    expect((await me.json("/api/v1/items/missing")).status).toBe(404)
    expect((await me.json("/api/v1/items/links", { method: "POST", body: {} })).status).toBe(400)
  })
})

describe("files API", () => {
  test("uploads an image and serves it back only to its owner", api, async ({ app, person: me }) => {
    const response = await upload(me, png, "pixel-art.png", "application/octet-stream", { tags: "art, small", note: "tiny" })
    expect(response.status).toBe(200)
    const { item } = await response.json()
    expect(item).toMatchObject({ type: "image", title: "pixel art", note: "tiny", file: { mimeType: "image/png" } })
    expect(item.tags.map((tag: { name: string }) => tag.name).toSorted()).toEqual(["art", "small"])

    const file = await me.fetch(`/api/v1/files/${item.file.id}`)
    expect(file.status).toBe(200)
    expect(file.headers.get("content-type")).toBe("image/png")
    expect(file.headers.get("content-security-policy")).toContain("sandbox")
    expect(file.headers.get("x-content-type-options")).toBe("nosniff")
    expect(Buffer.from(await file.arrayBuffer())).toEqual(png)

    const other = await signUp(app.baseUrl!)
    expect((await other.fetch(`/api/v1/files/${item.file.id}`)).status).toBe(404)
    expect((await visitor(app.baseUrl!).fetch(`/api/v1/files/${item.file.id}`)).status).toBe(401)
  })
})
