import { execFileSync } from "node:child_process"
import * as NodeFs from "node:fs"
import * as NodePath from "node:path"
import { aiKey } from "../../support/ai.ts"
import { adminEmail, connectAgent, eventually, failure, password, type Person, png, signIn, signUp, untar, upload } from "../../support/aruvi.ts"
import { api, describe, expect, test } from "../../support/test.ts"

/** Fills a library with folders, notes, a link, a trashed note and an image. */
const fill = async (me: Person) => {
  const note = (body: Record<string, unknown>) => me.json("/api/v1/items/notes", { method: "POST", body })
  const { body: { folder: parent } } = await me.json("/api/v1/folders", { method: "POST", body: { name: "Recipes" } })
  const { body: { folder: child } } = await me.json("/api/v1/folders", { method: "POST", body: { name: "South Indian", parentId: parent.id } })
  await note({ note: "# Dosa batter\n\nSoak rice and urad dal overnight.", tags: ["food"], folderId: child.id })
  // Two items with the same title in one folder get different file names.
  await note({ title: "Tray", note: "A second try: “more” fenugreek." })
  await me.json("/api/v1/items/links", {
    method: "POST",
    body: { url: "http://127.0.0.1:9/dosa?x=1&y=2", note: "A <good> one", tags: ["food", "web"], folderId: parent.id }
  })
  // Names outside ASCII go in a PAX record.
  await note({ title: "அருவி பற்றி", note: "நீர்வீழ்ச்சி" })
  const { body: { item: trashed } } = await note({ note: "Gone soon" })
  await me.json("/api/v1/items/trash", { method: "POST", body: { ids: [trashed.id] } })
  expect((await upload(me, png, "tray.png", "image/png")).status).toBe(200)
}

/** Runs `COUNT(*)` queries on a running Aruvi's database, read-only. */
const counts = (dataDir: string, queries: Record<string, string>) =>
  JSON.parse(execFileSync("bun", ["-e", `
    const { Database } = require("bun:sqlite")
    const db = new Database(process.argv[1], { readonly: true })
    const queries = JSON.parse(process.argv[2])
    console.log(JSON.stringify(Object.fromEntries(Object.entries(queries).map(([key, sql]) => [key, db.query(sql).get().n]))))
  `, NodePath.join(dataDir, "aruvi.db"), JSON.stringify(queries)], { encoding: "utf8" })) as Record<string, number>

/** The rows in each table. */
const rowCounts = (dataDir: string, tables: Array<string>) =>
  counts(dataDir, Object.fromEntries(tables.map((table) => [table, `SELECT COUNT(*) AS n FROM ${table}`])))

/** Jobs running, or waiting for their first try. A retry after a failure can wait. */
const jobsLeft = (dataDir: string) =>
  counts(dataDir, {
    jobs: "SELECT COUNT(*) AS n FROM effect_queue WHERE state = 'processing' OR (state = 'pending' AND attempts = 0)"
  }).jobs

const filesUnder = (dir: string): Array<string> =>
  NodeFs.existsSync(dir)
    ? NodeFs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name)
    : []

describe("export", () => {
  test("exports Markdown with frontmatter, folders and original files, leaving out the trash", api, async ({ app, person: me }) => {
    await fill(me)
    const response = await me.fetch("/api/v1/export/markdown")
    expect(response.status).toBe(200)
    expect(response.headers.get("content-disposition")).toMatch(/attachment; filename="aruvi-\d{4}-\d{2}-\d{2}\.tar\.gz"/)
    const files = untar(new Uint8Array(await response.arrayBuffer()))
    expect([...files.keys()].sort()).toEqual([
      "aruvi/README.md",
      "aruvi/Recipes/127.0.0.1 9 dosa.md",
      "aruvi/Recipes/South Indian/Dosa batter.md",
      "aruvi/Tray.md",
      "aruvi/tray (2).md",
      "aruvi/tray (2).png",
      "aruvi/அருவி பற்றி.md"
    ].sort())
    expect(files.get("aruvi/அருவி பற்றி.md")!.toString()).toContain("நீர்வீழ்ச்சி")
    const note = files.get("aruvi/Recipes/South Indian/Dosa batter.md")!.toString()
    expect(note).toMatch(/^---\ntitle: "Dosa batter"\ntype: note\nfolder: "Recipes\/South Indian"\ntags: \["food"\]\n/)
    expect(note).toContain("Soak rice and urad dal overnight.")
    expect(files.get("aruvi/tray (2).md")!.toString()).toContain('file: "tray (2).png"')
    expect(files.get("aruvi/tray (2).png")).toEqual(png)
    expect((await fetch(`${app.baseUrl}/api/v1/export/markdown`)).status).toBe(401)
  })

  test("exports links as a bookmarks file, which another library imports", api, async ({ app, person: me }) => {
    await fill(me)
    const response = await me.fetch("/api/v1/export/bookmarks")
    expect(response.headers.get("content-type")).toContain("text/html")
    const html = await response.text()
    expect(html).toMatch(/^<!DOCTYPE NETSCAPE-Bookmark-file-1>/)
    expect(html).toContain("<DT><H3>Recipes</H3>")
    expect(html).toMatch(/HREF="http:\/\/127\.0\.0\.1:9\/dosa\?x=1&amp;y=2" ADD_DATE="\d+" TAGS="(food,web|web,food)"/)
    expect(html).toContain("<DD>A &lt;good&gt; one")

    const before = (await me.json("/api/v1/items")).body.total
    const other = await signUp(app.baseUrl!)
    const file = new FormData()
    file.append("file", new File([html], "bookmarks.html", { type: "text/html" }))
    const imported = await other.fetch("/api/v1/items/import", { method: "POST", body: file })
    expect(imported.status).toBe(200)
    expect(await imported.json()).toMatchObject({ imported: 1, merged: 0, skipped: 0, change: { summary: "Imported 1 link" } })
    const [item] = (await other.json("/api/v1/items")).body.items
    expect(item).toMatchObject({ url: "http://127.0.0.1:9/dosa?x=1&y=2", note: "A <good> one" })
    expect(item.tags.map((tag: { name: string }) => tag.name).toSorted()).toEqual(["food", "web"])
    const folders = (await other.json("/api/v1/folders")).body
    expect(folders.find((folder: { id: string }) => folder.id === item.folderId)?.name).toBe("Recipes")
    expect((await me.json("/api/v1/items")).body.total).toBe(before)

    const notBookmarks = new FormData()
    notBookmarks.append("file", new File(["hello"], "notes.txt", { type: "text/plain" }))
    expect((await other.fetch("/api/v1/items/import", { method: "POST", body: notBookmarks })).status).toBe(400)
  })
})

describe("deleting accounts", () => {
  test("deleting an account takes its whole library, settings, agents, AI use and stored files", api, async ({ fresh, services }) => {
    const me = await signUp(fresh.origin, adminEmail, "Admin")
    // Their own AI, so their items get summaries, chunks and usage rows.
    const ai = { provider: "openai-compatible", baseUrl: services.ai.url, apiKey: aiKey }
    expect((await me.json("/api/v1/me/ai", {
      method: "PUT",
      body: { ...ai, chatModel: "fake-chat", embedding: { ...ai, model: "fake-embed" } }
    })).status).toBe(200)
    await me.json("/api/v1/me/settings", { method: "PATCH", body: { theme: "dark" } })
    await fill(me)
    const { access_token } = await connectAgent(me, `${fresh.origin}/mcp`)
    expect((await me.fetch("/api/v1/items", { headers: { authorization: `Bearer ${access_token}` } })).status).toBe(200)
    expect(filesUnder(NodePath.join(fresh.dataDir, "files")).length).toBeGreaterThan(0)

    const tables = [
      "items", "items_fts", "item_content", "folders", "tags", "item_tags", "files", "chunks", "activity",
      "user_settings", "ai_usage", "agent_access", "user", "session", "account", "oauthRefreshToken"
    ]
    // Every table has something of theirs before they go, once the AI has caught up.
    await eventually(async () => {
      const before = rowCounts(fresh.dataDir, tables)
      return Object.values(before).every((count) => count > 0) && jobsLeft(fresh.dataDir) === 0 ? before : undefined
    })

    expect((await me.json("/api/auth/delete-user", { method: "POST", body: { password: "not-my-password" } })).status).toBe(400)
    const deleted = await me.json("/api/auth/delete-user", { method: "POST", body: { password } })
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(200)

    expect(rowCounts(fresh.dataDir, tables)).toEqual(Object.fromEntries(tables.map((table) => [table, 0])))
    expect(filesUnder(NodePath.join(fresh.dataDir, "files"))).toEqual([])
    expect(await failure(signIn(fresh.origin, adminEmail))).toMatch(/401/)
  })

  test("the admin deletes someone else's account, and nobody else can", api, async ({ app, admin }) => {
    const member = await signUp(app.baseUrl!)
    await member.json("/api/v1/items/notes", { method: "POST", body: { note: "Mine" } })
    const users = (await admin.json("/api/v1/admin/users")).body as Array<{ id: string; email: string }>
    const memberId = users.find((user) => user.email === member.email)!.id
    const adminId = users.find((user) => user.email === adminEmail)!.id

    expect((await member.json(`/api/v1/admin/users/${adminId}`, { method: "DELETE" })).status).toBe(403)
    expect((await admin.json(`/api/v1/admin/users/${adminId}`, { method: "DELETE" })).status).toBe(400)
    expect((await admin.json(`/api/v1/admin/users/${memberId}`, { method: "DELETE" })).status).toBe(204)
    expect((await admin.json("/api/v1/admin/users")).body.map((user: { email: string }) => user.email)).not.toContain(member.email)
    // Their session ended with the account.
    expect((await member.json("/api/v1/items")).status).toBe(401)
  })
})
