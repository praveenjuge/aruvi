import { describe, expect, it, layer } from "@effect/vitest"
import { Effect } from "effect"
import { sniffFile } from "../src/files/FileTypes.ts"
import { Files } from "../src/files/Files.ts"
import { InstanceSettings } from "../src/InstanceSettings.ts"
import { extractFile, fetchLink } from "../src/jobs/Worker.ts"
import { Library } from "../src/library/Library.ts"
import { person, TestLibrary } from "./layers.ts"

/** A one-page PDF that says "Hogenakkal coracles". */
const pdf = new TextEncoder().encode(`%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 52>>stream
BT /F1 18 Tf 20 50 Td (Hogenakkal coracles) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
6 0 obj<</Title(River notes)>>endobj
trailer<</Root 1 0 R/Info 6 0 R>>
%%EOF`)

const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])

describe("files", () => {
  it.effect("knows files by their bytes, not their names", () =>
    Effect.sync(() => {
      expect(sniffFile(pdf)?.mimeType).toBe("application/pdf")
      expect(sniffFile(png)?.mimeType).toBe("image/png")
      expect(sniffFile(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))?.mimeType).toBe("image/svg+xml")
      expect(sniffFile(new TextEncoder().encode("#!/bin/sh\necho hi"))).toBeUndefined()
    }))

  layer(TestLibrary, { buildPerTest: true })((it) => {
    it.effect("saves an uploaded PDF and makes its text searchable", () =>
      Effect.gen(function*() {
        const files = yield* Files
        const library = yield* Library
        const { item, change } = yield* files.save(person("alice"), { bytes: pdf, name: "river-trip.pdf", tags: ["Trips"] })
        expect(item).toMatchObject({ type: "pdf", title: "river trip", file: { mimeType: "application/pdf" }, tags: [{ name: "trips" }] })
        expect(change.summary).toBe("Saved the PDF “river trip”")
        yield* extractFile({ userId: "alice", itemId: item.id })
        const detail = yield* library.getItem("alice", item.id)
        expect(detail.fetchStatus).toBe("ok")
        expect(detail.content).toContain("Hogenakkal coracles")
        expect((yield* library.search("alice", { query: "coracles" })).items.map((i) => i.id)).toEqual([item.id])
        const stored = yield* files.read("alice", item.file!.id)
        expect(new Uint8Array(yield* Effect.promise(() => stored.blob.arrayBuffer()))).toEqual(pdf)
        expect((yield* Effect.flip(files.read("bob", item.file!.id)))._tag).toBe("NotFound")
      }))

    it.effect("refuses files that aren't images or PDFs", () =>
      Effect.gen(function*() {
        const files = yield* Files
        const error = yield* Effect.flip(files.save(person("alice"), { bytes: new TextEncoder().encode("hello"), name: "a.txt" }))
        expect(error.message).toBe("Aruvi saves images and PDFs. That file is neither.")
      }))

    it.effect("turns a saved link to a PDF into a PDF item", () =>
      Effect.gen(function*() {
        const server = yield* Effect.acquireRelease(
          Effect.sync(() => Bun.serve({ port: 0, fetch: () => new Response(pdf, { headers: { "content-type": "application/pdf" } }) })),
          (server) => Effect.promise(() => server.stop(true))
        )
        yield* (yield* InstanceSettings).update({ allowPrivateNetworkFetch: true })
        const library = yield* Library
        const { item } = yield* library.saveLink(person("alice"), { url: `http://127.0.0.1:${server.port}/papers/monsoon-study.pdf` })
        yield* fetchLink({ userId: "alice", itemId: item.id }, 1, 3)
        yield* extractFile({ userId: "alice", itemId: item.id })
        const detail = yield* library.getItem("alice", item.id)
        expect(detail).toMatchObject({ type: "pdf", title: "monsoon study", fetchStatus: "ok", file: { mimeType: "application/pdf" } })
      }))

    it.effect("removes stored files when their items are deleted for good", () =>
      Effect.gen(function*() {
        const files = yield* Files
        const library = yield* Library
        const { item } = yield* files.save(person("alice"), { bytes: png, name: "dot.png" })
        yield* library.trashItems(person("alice"), [item.id])
        yield* library.deleteForever(person("alice"), [item.id])
        expect(yield* files.purgeOrphans).toBe(1)
        expect((yield* Effect.flip(files.read("alice", item.file!.id)))._tag).toBe("NotFound")
      }))
  })
})
