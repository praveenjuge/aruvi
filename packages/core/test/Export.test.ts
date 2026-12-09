import { expect, layer } from "@effect/vitest"
import { Effect, Layer, Stream } from "effect"
import { TestClock } from "effect/testing"
import { Zip } from "effect/encoding"
import { Exporter } from "../src/export/Export.ts"
import { Library } from "../src/library/Library.ts"
import { person, TestLibrary } from "./layers.ts"

const alice = person("alice")

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

/** Each entry of a zip file, by path. */
const unzip = (bytes: Uint8Array) =>
  Stream.make(bytes).pipe(
    // oxlint-disable-next-line effecttsgo/experimental-api-usage -- reading back what Epub.ts writes
    Stream.pipeThroughChannel(Zip.decode()),
    Stream.mapEffect((entry) => Stream.mkString(Stream.decodeText(entry.body)).pipe(Effect.map((body) => [entry.header.path, body] as const))),
    Stream.runCollect,
    Effect.map((entries) => new Map(entries)),
    Effect.orDie
  )

layer(TestLibrary.pipe(Layer.provideMerge(Exporter.layer.pipe(Layer.provide(TestLibrary)))), { buildPerTest: true })("Export", (it) => {
  it.effect("CSV opens as UTF-8 and doesn't run formulas", () =>
    Effect.gen(function*() {
      const library = yield* Library
      yield* library.saveNote(alice, { title: "=HYPERLINK(\"x\")", note: "line one\nline \"two\"", tags: ["café"] })
      const csv = yield* (yield* Exporter).csv("alice")
      expect(csv.startsWith("﻿")).toBe(true)
      expect(csv).toContain("'=HYPERLINK(\"\"x\"\")")
      expect(csv).toContain("\"line one\nline \"\"two\"\"\"")
      expect(csv).toContain("café")
      expect(yield* (yield* Exporter).csv("bob")).not.toContain("HYPERLINK")
    }))

  it.effect("Read later and a folder become e-books readers open", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const exporter = yield* Exporter
      const { folder } = yield* library.createFolder(alice, { name: "Rivers" })
      const { item } = yield* library.saveNote(alice, { title: "Deltas & fans", note: "Silt <script>alert(1)</script> spreads out.", folderId: folder.id })
      yield* library.updateItem(alice, item.id, { readLater: true })
      yield* library.addHighlight(alice, item.id, { quote: "spreads out" })

      const book = yield* exporter.epub("alice", null)
      // The type is the first entry, stored, so readers know the file by its first bytes.
      expect(text(book.slice(30, 58))).toBe("mimetypeapplication/epub+zip")
      const files = yield* unzip(book)
      expect([...files.keys()]).toEqual(expect.arrayContaining(["mimetype", "META-INF/container.xml", "OEBPS/content.opf", "OEBPS/nav.xhtml", "OEBPS/toc.ncx"]))
      expect(files.get("OEBPS/content.opf")).toContain("<dc:title>Read later</dc:title>")
      const chapter = [...files.entries()].find(([path]) => /OEBPS\/.*\d.*\.xhtml$/.test(path))?.[1] ?? ""
      expect(chapter).toContain("Deltas &amp; fans")
      expect(chapter).toContain("spreads out")
      expect(chapter).not.toContain("<script")

      const inFolder = yield* unzip(yield* exporter.epub("alice", { id: folder.id, path: "Rivers" }))
      expect(inFolder.get("OEBPS/content.opf")).toContain("<dc:title>Rivers</dc:title>")
      // Someone else's book has nothing of Alice's.
      const other = yield* unzip(yield* exporter.epub("bob", { id: folder.id, path: "Rivers" }))
      expect([...other.values()].join("")).not.toContain("Deltas")
    }))

  it.effect("sync versions change when an item's file would", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const exporter = yield* Exporter
      const { item } = yield* library.saveNote(alice, { title: "Tides", note: "Twice a day." })
      const [before] = yield* exporter.syncIndex("alice")
      yield* TestClock.adjust("1 second")
      expect(before?.id).toBe(item.id)
      expect(yield* exporter.syncIndex("alice")).toEqual([before])

      yield* library.updateItem(alice, item.id, { note: "Twice a day, mostly." })
      const [after] = yield* exporter.syncIndex("alice")
      expect(after?.version).not.toBe(before?.version)

      const [file] = yield* exporter.syncFiles("alice", [item.id])
      expect(file).toMatchObject({ id: item.id, version: after?.version, folder: [], name: "Tides" })
      expect(file?.text).toContain("Twice a day, mostly.")
      expect(yield* exporter.syncFiles("bob", [item.id])).toEqual([])

      yield* library.trashItems(alice, [item.id])
      expect(yield* exporter.syncIndex("alice")).toEqual([])
    }))
})
