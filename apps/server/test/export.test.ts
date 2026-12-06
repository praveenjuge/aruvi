import { SqliteLive } from "@aruvi/core/Platform"
import { expect, layer } from "@effect/vitest"
import { Effect, FileSystem, Path, Stream } from "effect"
import { Tar } from "effect/encoding"
import { SqlClient } from "effect/sql"
import { type Client, client, signedUp, TestApp, testPassword } from "./harness.ts"

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])

const upload = (browser: Client, name: string, fields: Record<string, string> = {}) => {
  const form = new FormData()
  form.append("file", new File([png], name, { type: "image/png" }))
  for (const [key, value] of Object.entries(fields)) form.append(key, value)
  return browser.fetch("/api/v1/items/files", { method: "POST", body: form })
}

/** The files in a `.tar.gz`, by path. */
const readArchive = (gzipped: ArrayBuffer) =>
  Stream.fromReadableStream({
    evaluate: () =>
      new Blob([gzipped]).stream().pipeThrough(new DecompressionStream("gzip") as ReadableWritablePair<Uint8Array, Uint8Array>),
    onError: (cause) => new Error("The archive couldn't be read.", { cause })
  }).pipe(
    Stream.orDie,
    Stream.pipeThroughChannel(Tar.decode()),
    Stream.filter((entry) => entry.header.type === "File"),
    Stream.mapEffect((entry) => Effect.map(Stream.mkUint8Array(entry.body), (bytes) => [entry.header.path, bytes] as const)),
    Stream.runCollect,
    Effect.map((entries) => new Map(entries))
  )

/** Every file under a directory, so a test can tell stored files are gone. */
const filesUnder = (dir: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    if (!(yield* fs.exists(dir))) return []
    const names = yield* fs.readDirectory(dir, { recursive: true })
    const files: Array<string> = []
    for (const name of names) {
      if ((yield* fs.stat(path.join(dir, name))).type === "File") files.push(name)
    }
    return files
  })

/** A library with folders, notes, a link, an upload and something in the trash. */
const fill = (me: Client) =>
  Effect.gen(function*() {
    const notes = (payload: Parameters<typeof me.api.items.saveNote>[0]["payload"]) => me.api.items.saveNote({ payload })
    const { folder: parent } = yield* me.api.folders.create({ payload: { name: "Recipes" } })
    const { folder: child } = yield* me.api.folders.create({ payload: { name: "South Indian", parentId: parent.id } })
    yield* notes({ note: "# Dosa batter\n\nSoak rice and urad dal overnight.", tags: ["food"], folderId: child.id })
    // Two items with the same title in one folder get different file names.
    yield* notes({ title: "Tray", note: "A second try: “more” fenugreek." })
    yield* me.api.items.saveLink({
      payload: { url: "http://127.0.0.1:9/dosa?x=1&y=2", note: "A <good> one", tags: ["food", "web"], folderId: parent.id }
    })
    // Names outside ASCII go in a PAX record.
    yield* notes({ title: "அருவி பற்றி", note: "நீர்வீழ்ச்சி" })
    const trashed = yield* notes({ note: "Gone soon" })
    yield* me.api.items.trash({ payload: { ids: [trashed.item.id] } })
    expect((yield* upload(me, "tray.png")).status).toBe(200)
  })

const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes)

layer(TestApp.layer(), { buildPerTest: true })("export and account deletion", (it) => {
  it.effect("exports Markdown with frontmatter, folders and original files, leaving out the trash", () =>
    Effect.gen(function*() {
      const me = yield* signedUp("me@aruvi.test")
      yield* fill(me)
      const response = yield* me.fetch("/api/v1/export/markdown")
      expect(response.status).toBe(200)
      expect(response.headers["content-disposition"]).toMatch(/attachment; filename="aruvi-\d{4}-\d{2}-\d{2}\.tar\.gz"/)
      const files = yield* readArchive(yield* response.arrayBuffer)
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
      expect(text(files.get("aruvi/அருவி பற்றி.md"))).toContain("நீர்வீழ்ச்சி")
      const note = text(files.get("aruvi/Recipes/South Indian/Dosa batter.md"))
      expect(note).toMatch(/^---\ntitle: "Dosa batter"\ntype: note\nfolder: "Recipes\/South Indian"\ntags: \["food"\]\n/)
      expect(note).toContain("Soak rice and urad dal overnight.")
      expect(text(files.get("aruvi/tray (2).md"))).toContain('file: "tray (2).png"')
      expect(files.get("aruvi/tray (2).png")).toEqual(png)
      expect((yield* (yield* client).fetch("/api/v1/export/markdown")).status).toBe(401)
    }))

  it.effect("exports links as a bookmarks file browsers import", () =>
    Effect.gen(function*() {
      const me = yield* signedUp("me@aruvi.test")
      yield* fill(me)
      const response = yield* me.fetch("/api/v1/export/bookmarks")
      expect(response.headers["content-type"]).toContain("text/html")
      const html = yield* response.text
      expect(html).toMatch(/^<!DOCTYPE NETSCAPE-Bookmark-file-1>/)
      expect(html).toContain("<DT><H3>Recipes</H3>")
      expect(html).toMatch(/HREF="http:\/\/127\.0\.0\.1:9\/dosa\?x=1&amp;y=2" ADD_DATE="\d+" TAGS="(food,web|web,food)"/)
      expect(html).toContain("<DD>A &lt;good&gt; one")
    }))

  it.effect("imports an exported bookmarks file into another library, with its folder, tags and note", () =>
    Effect.gen(function*() {
      const me = yield* signedUp("me@aruvi.test")
      yield* fill(me)
      const html = yield* (yield* me.fetch("/api/v1/export/bookmarks")).text
      const before = (yield* me.api.items.search({ query: {} })).total
      const other = yield* signedUp("other@aruvi.test")
      const form = new FormData()
      form.append("file", new File([html], "bookmarks.html", { type: "text/html" }))
      const response = yield* other.fetch("/api/v1/items/import", { method: "POST", body: form })
      expect(response.status).toBe(200)
      expect(yield* response.json).toMatchObject({ imported: 1, merged: 0, skipped: 0, change: { summary: "Imported 1 link" } })
      const [item] = (yield* other.api.items.search({ query: {} })).items
      expect(item).toMatchObject({ url: "http://127.0.0.1:9/dosa?x=1&y=2", note: "A <good> one" })
      expect(item?.tags.map((tag) => tag.name).toSorted()).toEqual(["food", "web"])
      const folders = yield* other.api.folders.list()
      expect(folders.find((folder) => folder.id === item?.folderId)?.name).toBe("Recipes")
      expect((yield* me.api.items.search({ query: {} })).total).toBe(before)

      const notBookmarks = new FormData()
      notBookmarks.append("file", new File(["hello"], "notes.txt", { type: "text/plain" }))
      const refused = yield* other.fetch("/api/v1/items/import", { method: "POST", body: notBookmarks })
      expect(refused.status).toBe(400)
    }))

  it.effect("deletes an account with its whole library and stored files", () =>
    Effect.gen(function*() {
      const app = yield* TestApp
      const path = yield* Path.Path
      const me = yield* signedUp("me@aruvi.test")
      yield* fill(me)
      const filesDir = path.join(app.dataDir, "files")
      expect((yield* filesUnder(filesDir)).length).toBeGreaterThan(0)
      const wrong = yield* me.json("/api/auth/delete-user", { method: "POST", body: { password: "not-my-password" } })
      expect(wrong.status).toBe(400)
      const deleted = yield* me.json("/api/auth/delete-user", { method: "POST", body: { password: testPassword } })
      expect(deleted.status, JSON.stringify(deleted.body)).toBe(200)

      yield* Effect.gen(function*() {
        const sql = yield* SqlClient.SqlClient
        for (const table of ["items", "folders", "tags", "item_tags", "files", "activity", "chunks", "user", "session", "account", "items_fts"]) {
          expect(yield* sql.unsafe(`SELECT COUNT(*) AS n FROM ${table}`), table).toEqual([{ n: 0 }])
        }
      }).pipe(Effect.provide(SqliteLive(path.join(app.dataDir, "aruvi.db"))))
      expect(yield* filesUnder(filesDir)).toEqual([])
      expect((yield* me.signIn("me@aruvi.test")).status).toBe(401)
    }))

  it.effect("lets the admin delete someone else's account, and nobody else", () =>
    Effect.gen(function*() {
      const me = yield* signedUp("me@aruvi.test")
      const member = yield* signedUp("member@aruvi.test")
      yield* member.api.items.saveNote({ payload: { note: "Mine" } })
      const users = yield* me.api.admin.users()
      const memberId = users.find((user) => user.email === "member@aruvi.test")!.id
      const adminId = users.find((user) => user.email === "me@aruvi.test")!.id

      expect((yield* member.json(`/api/v1/admin/users/${adminId}`, { method: "DELETE" })).status).toBe(403)
      expect((yield* me.json(`/api/v1/admin/users/${adminId}`, { method: "DELETE" })).status).toBe(400)
      expect((yield* me.json(`/api/v1/admin/users/${memberId}`, { method: "DELETE" })).status).toBe(204)
      expect((yield* me.api.admin.users()).map((user) => user.email)).toEqual(["me@aruvi.test"])
      // Their session ended with the account.
      expect((yield* member.json("/api/v1/items")).status).toBe(401)
    }))
})
