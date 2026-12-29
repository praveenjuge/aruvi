import { execFileSync } from "node:child_process"
import * as NodeFs from "node:fs"
import * as NodeOs from "node:os"
import { createServer } from "node:http"
import type * as NodeNet from "node:net"
import * as NodePath from "node:path"
import { adminEmail, failure, password, type Person, png, signIn, signUp, untar, upload } from "../../support/aruvi.ts"
import { api, describe, expect, test, serverTest } from "../../support/test.ts"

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

/** Counts the rows left in each table of a stopped or running Aruvi's database. */
const rowCounts = (dataDir: string, tables: Array<string>) =>
  JSON.parse(execFileSync("bun", ["-e", `
    const { Database } = require("bun:sqlite")
    const db = new Database(process.argv[1], { readonly: true })
    const tables = JSON.parse(process.argv[2])
    console.log(JSON.stringify(Object.fromEntries(tables.map((t) => [t, db.query("SELECT COUNT(*) AS n FROM " + t).get().n]))))
  `, NodePath.join(dataDir, "aruvi.db"), JSON.stringify(tables)], { encoding: "utf8" })) as Record<string, number>

const filesUnder = (dir: string): Array<string> =>
  NodeFs.existsSync(dir)
    ? NodeFs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name)
    : []

describe("export", () => {
  test("exports Markdown with frontmatter, folders and original files, leaving out the trash", api, async ({ app, person: me }) => {
    await fill(me)
    const dosa = (await me.json("/api/v1/items?q=dosa type:note")).body.items[0]
    await me.json("/api/v1/highlights", { method: "POST", body: { itemId: dosa.id, quote: "urad dal", note: "Whole, not split" } })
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
    expect(note).toContain("## Highlights\n\n> urad dal\n\nWhole, not split")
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

    const upload = (name: string, text: string) => {
      const form = new FormData()
      form.append("file", new File([text], name))
      return other.fetch("/api/v1/items/import", { method: "POST", body: form }).then((response) => response.json())
    }
    const json = JSON.stringify([{ href: "http://127.0.0.1:9/pinned", description: "From Pinboard", extended: "", tags: "old saved", time: "2020-01-02T00:00:00Z" }])
    expect(await upload("pinboard.json", json)).toMatchObject({ imported: 1, change: { summary: "Imported 1 link" } })
    expect(await upload("links.txt", "http://127.0.0.1:9/one\nhttp://127.0.0.1:9/two\nhttp://127.0.0.1:9/pinned\n"))
      .toMatchObject({ imported: 2, merged: 1 })
    const pinned = (await other.json("/api/v1/items?q=tag:saved")).body.items
    expect(pinned.map((i: { title: string; savedAt: number }) => [i.title, i.savedAt])).toEqual([["From Pinboard", Date.parse("2020-01-02T00:00:00Z")]])
  })

  test("exports CSV, Logseq pages and e-books, and serves Read later to e-reader apps over OPDS", api, async ({ app, person: me }) => {
    await fill(me)
    const csv = await me.fetch("/api/v1/export/csv")
    expect(csv.headers.get("content-disposition")).toMatch(/filename="aruvi-\d{4}-\d{2}-\d{2}\.csv"/)
    const table = await csv.text()
    expect(table.split("\r\n")[0]).toBe("Title,URL,Type,Tags,Folder,Note,Summary,Status,Pinned,Saved")
    expect(table).toContain("Dosa batter")
    expect(table).not.toContain("Gone soon")

    const logseq = untar(new Uint8Array(await (await me.fetch("/api/v1/export/markdown?style=logseq")).arrayBuffer()))
    const page = [...logseq.entries()].find(([name]) => name.startsWith("aruvi/pages/Dosa batter"))
    expect(String(page?.[1])).toMatch(/^title:: Dosa batter\n(.+\n)*folder:: Recipes\/South Indian\ntags:: \[\[food\]\]$/m)

    const dosa = (await me.json("/api/v1/items?q=dosa type:note")).body.items[0]
    await me.json(`/api/v1/items/${dosa.id}`, { method: "PATCH", body: { readLater: true } })
    const book = await me.fetch("/api/v1/export/epub")
    expect(book.headers.get("content-type")).toBe("application/epub+zip")
    const bytes = new Uint8Array(await book.arrayBuffer())
    expect(new TextDecoder().decode(bytes.slice(30, 58))).toBe("mimetypeapplication/epub+zip")
    const epubFile = NodePath.join(NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "aruvi-epub-")), "book.epub")
    NodeFs.writeFileSync(epubFile, bytes)
    const listing = execFileSync("unzip", ["-t", epubFile], { encoding: "utf8" })
    expect(listing).toContain("No errors detected")
    expect(listing).toContain("OEBPS/content.opf")
    const smart = (await me.json("/api/v1/folders", { method: "POST", body: { name: "Food", query: "tag:food" } })).body.folder
    expect((await me.fetch(`/api/v1/export/epub?folder=${smart.id}`)).status).toBe(404)
    expect((await me.fetch("/api/v1/export/epub?folder=Recipes/South%20Indian")).status).toBe(200)

    // E-reader apps sign in with a personal token as the password.
    const origin = app.baseUrl!
    const asked = await fetch(`${origin}/opds`)
    expect(asked.status).toBe(401)
    expect(asked.headers.get("www-authenticate")).toContain("Basic")
    const { body: { secret } } = await me.json("/api/v1/me/tokens", { method: "POST", body: { name: "KOReader", access: "read" } })
    const basic = { authorization: `Basic ${btoa(`me:${secret}`)}` }
    expect((await fetch(`${origin}/opds`, { headers: { authorization: `Basic ${btoa("me:wrong")}` } })).status).toBe(401)
    const catalog = await fetch(`${origin}/opds`, { headers: basic })
    expect(catalog.headers.get("content-type")).toContain("opds-catalog")
    const xml = await catalog.text()
    expect(xml).toContain("<title>Read later</title>")
    expect(xml).toContain("<title>Recipes / South Indian</title>")
    expect(xml).not.toContain("<title>Food</title>")
    const hrefs = [...xml.matchAll(/href="([^"]+\.epub)"/g)].map((match) => match[1]!)
    for (const href of hrefs) {
      const response = await fetch(href.replace(/^https?:\/\/[^/]+/, origin), { headers: basic })
      expect(response.status, href).toBe(200)
      expect(response.headers.get("content-type")).toBe("application/epub+zip")
    }
    const other = await signUp(origin)
    const theirs = (await other.json("/api/v1/me/tokens", { method: "POST", body: { name: "Mine", access: "read" } })).body.secret
    const someone = { authorization: `Basic ${btoa(`x:${theirs}`)}` }
    const folderHref = hrefs.find((href) => href.includes("/folders/"))!
    expect((await fetch(folderHref.replace(/^https?:\/\/[^/]+/, origin), { headers: someone })).status).toBe(404)
  })

  test("sync hands out each item's Markdown with a version that changes with it", api, async ({ person: me }) => {
    await fill(me)
    const index = (await me.json("/api/v1/export/sync")).body.items as Array<{ id: string; version: string }>
    expect(index).toHaveLength(5)
    const { body: { files } } = await me.json("/api/v1/export/sync", { method: "POST", body: { ids: index.map((entry) => entry.id) } })
    const dosa = files.find((file: { name: string }) => file.name === "Dosa batter")
    expect(dosa).toMatchObject({ folder: ["Recipes", "South Indian"] })
    expect(dosa.text).toContain("Soak rice")
    await me.json(`/api/v1/items/${dosa.id}`, { method: "PATCH", body: { note: "# Dosa batter\n\nSoak for 6 hours." } })
    const after = (await me.json("/api/v1/export/sync")).body.items as Array<{ id: string; version: string }>
    expect(after.find((entry) => entry.id === dosa.id)?.version).not.toBe(dosa.version)
  })
})

/** A site with one page that tries to run a script, and its image, until `close`. */
const site = async () => {
  const server = createServer((request, response) => {
    if (request.url === "/kolam.png") return response.writeHead(200, { "content-type": "image/png" }).end(png)
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><html><head><title>Kolam patterns</title>
      <script>document.title = "ran"</script></head><body><article><h1>Kolam patterns</h1>
      <p>Rice flour lines drawn at the doorstep every morning, a new pattern each day.</p>
      <img src="/kolam.png" alt="A kolam"></article></body></html>`)
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  return { url: `http://127.0.0.1:${(server.address() as NodeNet.AddressInfo).port}/kolam`, close: () => server.close() }
}

describe("page snapshots", () => {
  test("a saved link keeps a sandboxed copy of its page, exported next to its Markdown", api, async ({ fresh }) => {
    const me = await signUp(fresh.origin, adminEmail)
    await me.json("/api/v1/admin/settings", { method: "PATCH", body: { allowPrivateNetworkFetch: true } })
    const page = await site()
    try {
      const { body: { item } } = await me.json("/api/v1/items/links", { method: "POST", body: { url: page.url } })
      let detail = (await me.json(`/api/v1/items/${item.id}`)).body
      for (let tries = 0; detail.snapshot === null && tries < 100; tries++) {
        await new Promise((resolve) => setTimeout(resolve, 100))
        detail = (await me.json(`/api/v1/items/${item.id}`)).body
      }
      expect(detail).toMatchObject({ title: "Kolam patterns", snapshot: { fileId: expect.any(String) } })

      const response = await me.fetch(`/api/v1/files/${detail.snapshot.fileId}`)
      expect(response.headers.get("content-type")).toContain("text/html")
      expect(response.headers.get("content-security-policy")).toMatch(/^default-src 'none';.*; sandbox$/)
      const html = await response.text()
      expect(html).toContain("Rice flour lines")
      expect(html).toContain(`<img src="data:image/png;base64,${png.toString("base64")}" alt="A kolam">`)
      expect(html).not.toContain("<script")
      const other = await signUp(fresh.origin)
      expect((await other.fetch(`/api/v1/files/${detail.snapshot.fileId}`)).status).toBe(404)

      const files = untar(new Uint8Array(await (await me.fetch("/api/v1/export/markdown")).arrayBuffer()))
      expect(files.get("aruvi/Kolam patterns.md")!.toString()).toContain('snapshot: "Kolam patterns.html"')
      expect(files.get("aruvi/Kolam patterns.html")!.toString()).toBe(html)
    } finally {
      page.close()
    }
  })
})

describe("deleting accounts", () => {
  // The Worker's own tests check this in its database and bucket.
  serverTest("deleting an account takes its whole library and stored files", api, async ({ fresh }) => {
    const me = await signUp(fresh.origin, adminEmail)
    await fill(me)
    expect(filesUnder(NodePath.join(fresh.dataDir, "files")).length).toBeGreaterThan(0)
    expect((await me.json("/api/auth/delete-user", { method: "POST", body: { password: "not-my-password" } })).status).toBe(400)
    const deleted = await me.json("/api/auth/delete-user", { method: "POST", body: { password } })
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(200)

    const tables = ["items", "items_fts", "folders", "tags", "item_tags", "files", "activity", "chunks", "user", "session", "account"]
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
