import { describe, expect, it, layer } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { Importer } from "../src/import/Import.ts"
import { parseBookmarks, parseCsv, parseImport } from "../src/import/Parse.ts"
import { Library } from "../src/library/Library.ts"
import { person, TestLibrary } from "./layers.ts"

const alice = person("alice")

const chromeBookmarks = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file. -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1700000000" PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
    <DL><p>
        <DT><A HREF="https://example.com/a" ADD_DATE="1700000100" TAGS="Design,reading">Tom &amp; Jerry&#39;s page</A>
        <DD>A note about it
        <DT><H3>Work/Projects</H3>
        <DL><p>
            <DT><A HREF="https://example.com/b">B</A>
        </DL><p>
        <DT><A HREF="javascript:alert(1)">A bookmarklet</A>
    </DL><p>
    <DT><A HREF="https://example.com/c?utm_source=x">C</A>
</DL><p>
`

describe("parsing imports", () => {
  it("reads folders, tags, dates and notes from a bookmarks file", () => {
    const entries = parseBookmarks(chromeBookmarks)
    expect(entries).toEqual([
      {
        url: "https://example.com/a",
        title: "Tom & Jerry's page",
        note: "A note about it",
        tags: ["Design", "reading"],
        folder: ["Bookmarks bar"],
        savedAt: 1_700_000_100_000,
        archived: false,
        pinned: false
      },
      expect.objectContaining({ url: "https://example.com/b", folder: ["Bookmarks bar", "Work/Projects"], savedAt: undefined }),
      expect.objectContaining({ url: "javascript:alert(1)", folder: ["Bookmarks bar"] }),
      expect.objectContaining({ url: "https://example.com/c?utm_source=x", folder: [] })
    ])
  })

  it("reads Pocket's CSV, with read links archived", () => {
    const csv = "title,url,time_added,tags,status\n" +
      "\"Hello, world\",https://example.com/p,1700000000,a|b,archive\n" +
      "Unread one,https://example.com/q,1700000001,,unread\n"
    expect(parseCsv(csv)).toEqual([
      { url: "https://example.com/p", title: "Hello, world", note: "", tags: ["a", "b"], folder: [], savedAt: 1_700_000_000_000, archived: true, pinned: false },
      { url: "https://example.com/q", title: "Unread one", note: "", tags: [], folder: [], savedAt: 1_700_000_001_000, archived: false, pinned: false }
    ])
  })

  it("reads Instapaper's and Raindrop's CSV columns", () => {
    const instapaper = "URL,Title,Selection,Folder,Timestamp,Tags\nhttps://example.com/i,Insta,\"Quote with \"\"quotes\"\"\",Archive,1700000000,\"[\"\"x\"\"]\"\n"
    expect(parseCsv(instapaper)).toEqual([
      { url: "https://example.com/i", title: "Insta", note: "Quote with \"quotes\"", tags: ["x"], folder: [], savedAt: 1_700_000_000_000, archived: true, pinned: false }
    ])
    const raindrop = "id,title,note,excerpt,url,folder,tags,created\n1,Rain,,An excerpt,https://example.com/r,Design/Type,\"fonts, type\",2024-03-01T10:00:00.000Z\n"
    expect(parseCsv(raindrop)).toEqual([
      {
        url: "https://example.com/r",
        title: "Rain",
        note: "An excerpt",
        tags: ["fonts", "type"],
        folder: ["Design", "Type"],
        savedAt: Date.parse("2024-03-01T10:00:00.000Z"),
        archived: false,
        pinned: false
      }
    ])
  })

  it("pins favourites and starred links", () => {
    const raindrop = "title,url,folder,favorite\nFav,https://example.com/f,Design,true\nPlain,https://example.com/g,Design,false\n"
    expect(parseCsv(raindrop)?.map((entry) => entry.pinned)).toEqual([true, false])
    const instapaper = "URL,Title,Folder\nhttps://example.com/s,Star,Starred\n"
    expect(parseCsv(instapaper)).toEqual([expect.objectContaining({ folder: [], pinned: true })])
  })

  it("recognizes neither a CSV without a url column nor plain text", () => {
    expect(parseImport("name,email\na,b\n")).toBeUndefined()
    expect(parseImport("just some words")).toBeUndefined()
    expect(parseImport("﻿url\nhttps://example.com\n")).toHaveLength(1)
    expect(parseImport("Read this later: https://example.com/a\nand also\nthat")).toBeUndefined()
    expect(parseImport("[1, 2]")).toBeUndefined()
    expect(parseImport("{not json")).toBeUndefined()
  })

  it("reads JSON exports and lists of addresses", () => {
    const pinboard = JSON.stringify([
      { href: "https://example.com/p", description: "Pin title", extended: "Longer note", tags: "design web-dev", time: "2024-03-01T10:00:00Z", toread: "yes" }
    ])
    expect(parseImport(pinboard)).toEqual([{
      url: "https://example.com/p",
      title: "Pin title",
      note: "Longer note",
      tags: ["design", "web-dev"],
      folder: [],
      savedAt: Date.parse("2024-03-01T10:00:00Z"),
      archived: false,
      pinned: false
    }])
    const wallabag = JSON.stringify([{ url: "https://example.com/w", title: "W", tags: ["a", "b"], is_archived: 1, is_starred: 0, created_at: "2023-05-06" }])
    expect(parseImport(wallabag)).toEqual([expect.objectContaining({ url: "https://example.com/w", tags: ["a", "b"], archived: true, pinned: false })])
    const nested = JSON.stringify({ bookmarks: [{ url: "https://example.com/n", title: "N", labels: [{ name: "Reading" }], state: "ARCHIVED", savedAt: 1_700_000_000_000 }] })
    expect(parseImport(nested)).toEqual([expect.objectContaining({ tags: ["Reading"], archived: true, savedAt: 1_700_000_000_000 })])
    expect(parseImport("# my links\nhttps://example.com/1\n\nhttps://example.com/2\n")?.map((entry) => entry.url))
      .toEqual(["https://example.com/1", "https://example.com/2"])
  })
})

const ImportLibrary = Importer.layer.pipe(Layer.provideMerge(TestLibrary))

describe("importing a bookmarks file", () => {
  // Dates later than now are brought back to now, so the clock starts after the file's dates,
  // and before the layers start, so their timers don't replay decades.
  it.effect("imports links into their folders as one change that undo takes back", () =>
    Effect.andThen(TestClock.setTime(Date.parse("2026-01-01T00:00:00Z")), Effect.gen(function*() {
      const library = yield* Library
      const importer = yield* Importer
      const { item: existing } = yield* library.saveLink(alice, { url: "https://example.com/c", tags: ["mine"] })
      const result = yield* importer.importFile(alice, chromeBookmarks)
      expect(result).toMatchObject({ imported: 2, merged: 1, skipped: 1 })
      expect(result.change.summary).toBe("Imported 2 links; 1 link was already saved; skipped 1 that wasn't a web address")

      const folders = yield* library.listFolders("alice")
      expect(folders.map((f) => f.name).toSorted()).toEqual(["Bookmarks bar", "Work-Projects"])
      const page = yield* library.search("alice", { query: "" })
      expect(page.total).toBe(3)
      const a = page.items.find((item) => item.url === "https://example.com/a")!
      expect(a).toMatchObject({ title: "Tom & Jerry's page", note: "A note about it", savedAt: 1_700_000_100_000 })
      expect(a.tags.map((t) => [t.name, t.addedBy])).toEqual([["design", "person"], ["reading", "person"]])
      // The link already saved keeps its place and its tags.
      expect(page.items.find((item) => item.id === existing.id)?.tags.map((t) => t.name)).toEqual(["mine"])

      yield* library.undo(alice, result.change.activityId!)
      expect((yield* library.search("alice", { query: "" })).items.map((item) => item.id)).toEqual([existing.id])
      expect(yield* library.listFolders("alice")).toEqual([])

      // Redo brings the links back into their folders.
      yield* library.redo(alice, result.change.activityId!)
      const restored = yield* library.search("alice", { query: "" })
      expect(restored.total).toBe(3)
      const work = (yield* library.listFolders("alice")).find((f) => f.name === "Work-Projects")
      expect(restored.items.find((item) => item.url === "https://example.com/b")?.folderId).toBe(work?.id)
    }).pipe(Effect.provide(ImportLibrary))))
})

layer(ImportLibrary, { buildPerTest: true })("Importer", (it) => {
  it.effect("adds the file's tags to links already saved, and runs again safely", () =>
    Effect.gen(function*() {
      const importer = yield* Importer
      const library = yield* Library
      const csv = "url,title,tags\nhttps://example.com/x,X,one\n"
      yield* importer.importFile(alice, csv)
      const again = yield* importer.importFile(alice, "url,tags\nhttps://example.com/x,\"one,two\"\n")
      expect(again).toMatchObject({ imported: 0, merged: 1 })
      const [item] = (yield* library.search("alice", { query: "" })).items
      expect(item?.title).toBe("X")
      expect(item?.tags.map((t) => t.name)).toEqual(["one", "two"])
    }))

  it.effect("never files links in a smart folder with the same path", () =>
    Effect.gen(function*() {
      const importer = yield* Importer
      const library = yield* Library
      const smart = (yield* library.createFolder(alice, { name: "Bookmarks bar", query: "tag:x" })).folder
      yield* importer.importFile(alice, chromeBookmarks)
      const folders = yield* library.listFolders("alice")
      expect(folders.map((f) => f.name).toSorted()).toEqual(["Bookmarks bar", "Bookmarks bar (imported)", "Work-Projects"])
      const page = yield* library.search("alice", { query: "" })
      expect(page.items.some((item) => item.folderId === smart.id)).toBe(false)
      // A second import reuses that folder.
      yield* importer.importFile(alice, chromeBookmarks.replace("https://example.com/a", "https://example.com/z"))
      expect((yield* library.listFolders("alice")).filter((f) => f.name === "Bookmarks bar (imported)")).toHaveLength(1)
    }))

  it("refuses files it can't read or that hold no links", () =>
    Effect.gen(function*() {
      const importer = yield* Importer
      expect((yield* Effect.flip(importer.importFile(alice, "hello"))).message).toContain("bookmarks file")
      expect((yield* Effect.flip(importer.importFile(alice, "url\njavascript:void(0)\n"))).message).toBe("There were no links to import in that file.")
    }))
})
