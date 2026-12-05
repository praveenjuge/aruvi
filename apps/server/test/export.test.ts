import * as NodeFs from "node:fs"
import * as NodePath from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { type Client, makeTestApp, run, testPassword } from "./harness.ts"

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])

const upload = (client: Client, name: string, fields: Record<string, string> = {}) => {
  const form = new FormData()
  form.append("file", new File([png], name, { type: "image/png" }))
  for (const [key, value] of Object.entries(fields)) form.append(key, value)
  return client.fetch("/api/v1/items/files", { method: "POST", body: form })
}

/** Every file under a directory, so a test can tell stored files are gone. */
const filesUnder = (dir: string): Array<string> =>
  NodeFs.existsSync(dir)
    ? NodeFs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name)
    : []

describe("export and account deletion", () => {
  let app: ReturnType<typeof makeTestApp>
  let me: Client
  beforeEach(async () => {
    app = makeTestApp()
    me = app.client()
    await me.signUp("me@aruvi.test")
  })
  afterEach(() => app.close())

  const fill = async () => {
    const notes = (payload: Parameters<typeof me.api.items.saveNote>[0]["payload"]) => run(me.api.items.saveNote({ payload }))
    const { folder: parent } = await run(me.api.folders.create({ payload: { name: "Recipes" } }))
    const { folder: child } = await run(me.api.folders.create({ payload: { name: "South Indian", parentId: parent.id } }))
    await notes({ note: "# Dosa batter\n\nSoak rice and urad dal overnight.", tags: ["food"], folderId: child.id })
    // Two items with the same title in one folder get different file names.
    await notes({ title: "Tray", note: "A second try: “more” fenugreek." })
    await run(me.api.items.saveLink({
      payload: { url: "http://127.0.0.1:9/dosa?x=1&y=2", note: "A <good> one", tags: ["food", "web"], folderId: parent.id }
    }))
    // Names outside ASCII go in a PAX record.
    await notes({ title: "அருவி பற்றி", note: "நீர்வீழ்ச்சி" })
    const trashed = await notes({ note: "Gone soon" })
    await run(me.api.items.trash({ payload: { ids: [trashed.item.id] } }))
    expect((await upload(me, "tray.png")).status).toBe(200)
  }

  it("exports Markdown with frontmatter, folders and original files, leaving out the trash", async () => {
    await fill()
    const response = await me.fetch("/api/v1/export/markdown")
    expect(response.status).toBe(200)
    expect(response.headers.get("content-disposition")).toMatch(/attachment; filename="aruvi-\d{4}-\d{2}-\d{2}\.tar\.gz"/)
    const archive = new Bun.Archive(new Uint8Array(await response.arrayBuffer()))
    const files = await archive.files()
    const names = [...files.keys()].sort()
    expect(names).toEqual([
      "aruvi/README.md",
      "aruvi/Recipes/127.0.0.1 9 dosa.md",
      "aruvi/Recipes/South Indian/Dosa batter.md",
      "aruvi/Tray.md",
      "aruvi/tray (2).md",
      "aruvi/tray (2).png",
      "aruvi/அருவி பற்றி.md"
    ])
    expect(await files.get("aruvi/அருவி பற்றி.md")!.text()).toContain("நீர்வீழ்ச்சி")
    const note = await files.get("aruvi/Recipes/South Indian/Dosa batter.md")!.text()
    expect(note).toMatch(/^---\ntitle: "Dosa batter"\ntype: note\nfolder: "Recipes\/South Indian"\ntags: \["food"\]\n/)
    expect(note).toContain("Soak rice and urad dal overnight.")
    expect(await files.get("aruvi/tray (2).md")!.text()).toContain('file: "tray (2).png"')
    expect(new Uint8Array(await files.get("aruvi/tray (2).png")!.arrayBuffer())).toEqual(png)
    expect((await app.client().fetch("/api/v1/export/markdown")).status).toBe(401)
  })

  it("exports links as a bookmarks file browsers import", async () => {
    await fill()
    const response = await me.fetch("/api/v1/export/bookmarks")
    expect(response.headers.get("content-type")).toContain("text/html")
    const html = await response.text()
    expect(html).toMatch(/^<!DOCTYPE NETSCAPE-Bookmark-file-1>/)
    expect(html).toContain("<DT><H3>Recipes</H3>")
    expect(html).toMatch(/HREF="http:\/\/127\.0\.0\.1:9\/dosa\?x=1&amp;y=2" ADD_DATE="\d+" TAGS="(food,web|web,food)"/)
    expect(html).toContain("<DD>A &lt;good&gt; one")
  })

  it("imports an exported bookmarks file into another library, with its folder, tags and note", async () => {
    await fill()
    const html = await (await me.fetch("/api/v1/export/bookmarks")).text()
    const before = (await run(me.api.items.search({ query: {} }))).total
    const other = app.client()
    await other.signUp("other@aruvi.test")
    const form = new FormData()
    form.append("file", new File([html], "bookmarks.html", { type: "text/html" }))
    const response = await other.fetch("/api/v1/items/import", { method: "POST", body: form })
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result).toMatchObject({ imported: 1, merged: 0, skipped: 0, change: { summary: "Imported 1 link" } })
    const [item] = (await run(other.api.items.search({ query: {} }))).items
    expect(item).toMatchObject({ url: "http://127.0.0.1:9/dosa?x=1&y=2", note: "A <good> one" })
    expect(item?.tags.map((tag) => tag.name).toSorted()).toEqual(["food", "web"])
    const folders = await run(other.api.folders.list())
    expect(folders.find((folder) => folder.id === item?.folderId)?.name).toBe("Recipes")
    expect((await run(me.api.items.search({ query: {} }))).total).toBe(before)

    const notBookmarks = new FormData()
    notBookmarks.append("file", new File(["hello"], "notes.txt", { type: "text/plain" }))
    const refused = await other.fetch("/api/v1/items/import", { method: "POST", body: notBookmarks })
    expect(refused.status).toBe(400)
  })

  it("deletes an account with its whole library and stored files", async () => {
    await fill()
    expect(filesUnder(app.dataDir + "/files").length).toBeGreaterThan(0)
    const wrong = await me.json("/api/auth/delete-user", { method: "POST", body: { password: "not-my-password" } })
    expect(wrong.status).toBe(400)
    const deleted = await me.json("/api/auth/delete-user", { method: "POST", body: { password: testPassword } })
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(200)

    const { Database } = await import("bun:sqlite")
    const db = new Database(NodePath.join(app.dataDir, "aruvi.db"), { readonly: true })
    for (const table of ["items", "folders", "tags", "item_tags", "files", "activity", "chunks", "user", "session", "account"]) {
      expect(db.query(`SELECT COUNT(*) AS n FROM ${table}`).get(), table).toEqual({ n: 0 })
    }
    expect(db.query("SELECT COUNT(*) AS n FROM items_fts").get()).toEqual({ n: 0 })
    db.close()
    expect(filesUnder(app.dataDir + "/files")).toEqual([])
    expect((await me.signIn("me@aruvi.test")).status).toBe(401)
  })

  it("lets the admin delete someone else's account, and nobody else", async () => {
    const member = app.client()
    await member.signUp("member@aruvi.test")
    await run(member.api.items.saveNote({ payload: { note: "Mine" } }))
    const users = await run(me.api.admin.users())
    const memberId = users.find((user) => user.email === "member@aruvi.test")!.id
    const adminId = users.find((user) => user.email === "me@aruvi.test")!.id

    expect((await member.json(`/api/v1/admin/users/${adminId}`, { method: "DELETE" })).status).toBe(403)
    expect((await me.json(`/api/v1/admin/users/${adminId}`, { method: "DELETE" })).status).toBe(400)
    expect((await me.json(`/api/v1/admin/users/${memberId}`, { method: "DELETE" })).status).toBe(204)
    expect((await run(me.api.admin.users())).map((user) => user.email)).toEqual(["me@aruvi.test"])
    // Their session ended with the account.
    expect((await member.json("/api/v1/items")).status).toBe(401)
  })
})
