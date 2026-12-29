import { png, signUp, upload, visitor } from "../../support/aruvi.ts"
import { api, describe, expect, onCloudflare, test } from "../../support/test.ts"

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

  test("sorts a list and hands back every id it matches, in order", api, async ({ person: me }) => {
    for (const title of ["banana", "Apple", "cherry"]) await me.json("/api/v1/items/notes", { method: "POST", body: { title, note: "fruit" } })
    const list = async (query: Record<string, string>) =>
      (await me.json(`/api/v1/items?${new URLSearchParams(query)}`)).body.items.map((item: { title: string }) => item.title)
    expect(await list({})).toEqual(["cherry", "Apple", "banana"])
    expect(await list({ sort: "oldest" })).toEqual(["banana", "Apple", "cherry"])
    expect(await list({ q: "fruit", sort: "title" })).toEqual(["Apple", "banana", "cherry"])
    expect((await me.json("/api/v1/items?sort=sideways")).status).toBe(400)

    const page = await me.json("/api/v1/items?sort=title")
    const { body } = await me.json("/api/v1/items/ids?sort=title")
    expect(body.ids).toEqual(page.body.items.map((item: { id: string }) => item.id))
    // One bulk change acts on all of them, and one undo takes it back.
    const pinned = await me.json("/api/v1/items/bulk", { method: "POST", body: { ids: body.ids, pinned: true } })
    expect((await me.json("/api/v1/items/ids?q=is:pinned")).body.ids).toHaveLength(3)
    await me.json(`/api/v1/activity/${pinned.body.activityId}/undo`, { method: "POST" })
    expect((await me.json("/api/v1/items/ids?q=is:pinned")).body.ids).toEqual([])
  })

  test("changes a link's address and cover, and fetches it again, all through the activity log", api, async ({ person: me }) => {
    const save = async (url: string) => (await me.json("/api/v1/items/links", { method: "POST", body: { url } })).body.item
    const dosa = await save("http://127.0.0.1:9/recipes/dosa")
    await save("http://127.0.0.1:9/recipes/idli")
    const patch = (body: object) => me.json(`/api/v1/items/${dosa.id}`, { method: "PATCH", body })

    const taken = await patch({ url: "127.0.0.1:9/recipes/idli/" })
    expect(taken).toMatchObject({ status: 409, body: { message: "That address is already saved as “http://127.0.0.1:9/recipes/idli”." } })
    const moved = await patch({ url: "http://127.0.0.1:9/recipes/masala-dosa" })
    expect(moved.body).toMatchObject({ item: { url: "http://127.0.0.1:9/recipes/masala-dosa" }, change: { summary: "Changed the address of “http://127.0.0.1:9/recipes/dosa”" } })

    expect((await patch({ coverUrl: "https://images.example/dosa.jpg" })).body.item.coverUrl).toBe("https://images.example/dosa.jpg")
    const body = new FormData()
    body.append("file", new File([new Uint8Array(png)], "dosa.png", { type: "image/png" }))
    const response = await me.fetch(`/api/v1/items/${dosa.id}/cover`, { method: "POST", body })
    expect(response.status).toBe(200)
    const uploaded = { body: await response.json() }
    const cover = await me.fetch(uploaded.body.item.coverUrl)
    expect(cover.headers.get("content-type")).toBe("image/png")
    await me.json(`/api/v1/activity/${uploaded.body.change.activityId}/undo`, { method: "POST" })
    expect((await me.json(`/api/v1/items/${dosa.id}`)).body.coverUrl).toBe("https://images.example/dosa.jpg")

    const refetched = await me.json("/api/v1/items/refetch", { method: "POST", body: { ids: [dosa.id] } })
    expect(refetched.body).toEqual({ activityId: null, summary: "Fetching “http://127.0.0.1:9/recipes/masala-dosa” again" })
    const log = await me.json("/api/v1/activity?limit=4")
    expect(log.body.entries.map((entry: { action: string }) => entry.action)).toEqual(["refetch", "update", "update", "update"])
  })

  test("explains bad input", api, async ({ person: me }) => {
    const bad = await me.json("/api/v1/items/links", { method: "POST", body: { url: "not a url" } })
    expect(bad).toMatchObject({ status: 400, body: { message: "That doesn't look like a web address." } })
    expect((await me.json("/api/v1/items/missing")).status).toBe(404)
    expect((await me.json("/api/v1/items/links", { method: "POST", body: {} })).status).toBe(400)
  })

  test("sends changes to the owner's open tabs", api, async ({ app, person: me }) => {
    const connect = (from: string) =>
      new WebSocket(`${app.baseUrl!.replace("http", "ws")}/api/v1/events`, {
        headers: { origin: from, cookie: me.cookies.map(({ name, value }) => `${name}=${value}`).join("; ") }
      } as never)
    const tab = connect(app.baseUrl!)
    const heard = new Promise((resolve) => tab.addEventListener("message", ({ data }) => resolve(JSON.parse(data))))
    await new Promise((resolve, reject) => {
      tab.addEventListener("open", resolve)
      tab.addEventListener("error", reject)
    })
    const { body: { item } } = await me.json("/api/v1/items/notes", { method: "POST", body: { note: "hello" } })
    expect(await heard).toEqual([{ kind: "items", ids: [item.id] }])
    tab.close()

    // Another site can't listen in with the person's cookie.
    const elsewhere = connect("https://evil.example")
    await new Promise((resolve) => elsewhere.addEventListener("error", resolve))
    expect(elsewhere.readyState).not.toBe(WebSocket.OPEN)
  })

  test("keeps libraries apart", api, async ({ app, person: me }) => {
    const { body: { item } } = await me.json("/api/v1/items/notes", { method: "POST", body: { note: "mine" } })
    const other = await signUp(app.baseUrl!)
    expect((await other.json(`/api/v1/items/${item.id}`)).status).toBe(404)
    expect((await other.json("/api/v1/items")).body.total).toBe(0)
    expect((await other.json("/api/v1/items/trash", { method: "POST", body: { ids: [item.id] } })).status).toBe(404)
    expect((await me.json(`/api/v1/items/${item.id}`)).body.state).toBe("active")
    expect((await visitor(app.baseUrl!).fetch("/api/v1/events")).status).toBe(401)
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

  test("refuses files that aren't images or PDFs, whatever their name says", api, async ({ person: me }) => {
    const response = await upload(me, Buffer.from("<html><script>alert(1)</script></html>"), "fake.png")
    expect(response.status).toBe(400)
    expect((await response.json()).message).toContain("images and PDFs")
  })

  test("a new folder takes its items in one undoable change; folder suggestions need AI", api, async ({ person: me }) => {
    const ids: Array<string> = []
    for (const note of ["Compost", "Roses", "Seedlings"]) ids.push((await me.json("/api/v1/items/notes", { method: "POST", body: { note } })).body.item.id)
    const made = await me.json("/api/v1/folders", { method: "POST", body: { name: "Garden", itemIds: ids } })
    expect(made.body.change.summary).toBe("Created the folder “Garden” with 3 items")
    expect((await me.json("/api/v1/items?q=folder:Garden")).body.total).toBe(3)
    await me.json(`/api/v1/activity/${made.body.change.activityId}/undo`, { method: "POST" })
    expect((await me.json("/api/v1/items?q=is:unfiled")).body.total).toBe(3)
    const smart = await me.json("/api/v1/folders", { method: "POST", body: { name: "Smart", query: "tag:x", itemIds: ids } })
    expect(smart.status).toBe(400)
    // Cloudflare has AI from the start.
    if (onCloudflare) return
    const suggest = await me.json("/api/v1/folders/suggest", { method: "POST" })
    expect(suggest.status).toBe(400)
    expect(suggest.body.message).toContain("need AI")
  })
})
