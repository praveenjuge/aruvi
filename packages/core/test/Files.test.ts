import { describe, expect, it, layer } from "@effect/vitest"
import { Clock, Effect, Stream } from "effect"
import { HttpServerResponse } from "effect/http"
import { Storage } from "../src/account/Storage.ts"
import { sniffFile } from "../src/files/FileTypes.ts"
import { FileStorage } from "../src/files/FileStorage.ts"
import { Files, type SaveFileInput } from "../src/files/Files.ts"
import { extractFile, fetchLink } from "../src/jobs/Worker.ts"
import type { Caller } from "../src/library/Changes.ts"
import { Library } from "../src/library/Library.ts"
import { fakeServer } from "./FakeServer.ts"
import { person, TestLibrary } from "./layers.ts"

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

type Saving = Omit<SaveFileInput, "file"> & { readonly file: Uint8Array }
const add = (bytes: Uint8Array) => Files.use((files) => files.add(Stream.succeed(bytes)))
const save = (caller: Caller, input: Saving) =>
  Effect.flatMap(add(input.file), (file) => Files.use((files) => files.save(caller, { ...input, file })))
const stored = Effect.fnUntraced(function*(fileId: string) {
  const { key } = yield* (yield* Files).find(fileId)
  return yield* Stream.mkUint8Array(yield* (yield* FileStorage).get(key))
})
const setCover = (caller: Caller, itemId: string, bytes: Uint8Array, name: string) =>
  Effect.flatMap(add(bytes), (file) => Files.use((files) => files.setCover(caller, itemId, file, name)))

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
        const library = yield* Library
        const { item, change } = yield* save(person, { file: pdf, name: "river-trip.pdf", tags: ["Trips"] })
        expect(item).toMatchObject({ type: "pdf", title: "river trip", file: { mimeType: "application/pdf" }, tags: [{ name: "trips" }] })
        expect(change.summary).toBe("Saved the PDF “river trip”")
        yield* extractFile({ itemId: item.id })
        const detail = yield* library.getItem(item.id)
        expect(detail.fetchStatus).toBe("ok")
        expect(detail.content).toContain("Hogenakkal coracles")
        expect((yield* library.search({ query: "coracles" })).items.map((i) => i.id)).toEqual([item.id])
        expect(yield* stored(item.file!.id)).toEqual(pdf)
      }))

    it.effect("saves a file once, however often an app sends it, and keeps one copy", () =>
      Effect.gen(function*() {
        const photo = { id: "01a2c7df-7b33-7483-bade-b5b51117c0a9", file: png, name: "photo.png" }
        const { item } = yield* save(person, photo)
        expect(item.id).toBe(photo.id)
        const again = yield* add(png)
        expect((yield* (yield* Files).save(person, { ...photo, file: again })).item).toEqual(item)
        expect(yield* Effect.flip((yield* FileStorage).get(again.key))).toMatchObject({ _tag: "StorageError" })
        expect(yield* Effect.flip(save(person, { ...photo, id: "photo" }))).toMatchObject({ _tag: "BadRequest" })
      }))

    it.effect("saves a file with a percent sign in its name", () =>
      Effect.gen(function*() {
        const { item } = yield* save(person, { file: png, name: "50% off.png" })
        expect(item.title).toBe("50% off")
      }))

    it.effect("counts a person's files and trash in their storage", () =>
      Effect.gen(function*() {
        const library = yield* Library
        const usage = Storage.use((storage) => storage.usage).pipe(Effect.provide(Storage.layer))
        const empty = yield* usage
        expect(empty).toMatchObject({ items: { count: 0, bytes: 0 }, files: { count: 0, bytes: 0 }, trash: { count: 0, bytes: 0 }, total: 0 })
        const { item } = yield* save(person, { file: png, name: "dot.png" })
        const saved = yield* usage
        expect(saved).toMatchObject({ items: { count: 1 }, files: { count: 1, bytes: png.byteLength }, trash: { count: 0 } })
        expect(saved.total).toBeGreaterThanOrEqual(png.byteLength)
        yield* library.trashItems(person, [item.id])
        const trashed = yield* usage
        expect(trashed.trash.count).toBe(1)
        expect(trashed.trash.bytes).toBe(trashed.items.bytes + png.byteLength)
      }))

    it.effect("refuses files that aren't images or PDFs", () =>
      Effect.gen(function*() {
        const error = yield* Effect.flip(save(person, { file: new TextEncoder().encode("hello"), name: "a.txt" }))
        expect(error.message).toBe("Aruvi saves images and PDFs. That file is neither.")
      }))

    it.effect("turns a saved link to a PDF into a PDF item", () =>
      Effect.gen(function*() {
        const server = yield* fakeServer(Effect.succeed(HttpServerResponse.uint8Array(pdf, { contentType: "application/pdf" })))
        const library = yield* Library
        const { item } = yield* library.saveLink(person, { url: `${server}/papers/monsoon-study.pdf` })
        yield* fetchLink({ itemId: item.id }, 1, 3)
        yield* extractFile({ itemId: item.id })
        const detail = yield* library.getItem(item.id)
        expect(detail).toMatchObject({ type: "pdf", title: "monsoon study", fetchStatus: "ok", file: { mimeType: "application/pdf" } })

        const files = yield* Files
        const again = yield* add(pdf)
        yield* files.attachToLink(item.id, again, `${server}/papers/monsoon-study.pdf`)
        expect((yield* library.getItem(item.id)).file).toEqual(detail.file)
        expect((yield* Effect.flip((yield* FileStorage).get(again.key)))._tag).toBe("StorageError")
      }))

    it.effect("uploads a link's cover, keeps it through undo and redo, and removes it with the link", () =>
      Effect.gen(function*() {
        const files = yield* Files
        const library = yield* Library
        const alice = person
        const { item } = yield* library.saveLink(alice, { url: "https://example.com/kaveri" })
        const { item: covered, change } = yield* setCover(alice, item.id, png, "kaveri.png")
        expect(change.summary).toBe("Changed the cover of “https://example.com/kaveri”")
        expect(covered.file).toBeNull()
        const fileId = covered.coverUrl!.replace("/api/v1/files/", "")
        expect(yield* stored(fileId)).toEqual(png)
        yield* library.undo(alice, change.activityId!)
        expect((yield* library.getItem(item.id)).coverUrl).toBeNull()
        expect(yield* files.purgeOrphans).toBe(0)
        yield* library.redo(alice, change.activityId!)
        expect((yield* library.getItem(item.id)).coverUrl).toBe(covered.coverUrl)

        expect((yield* Effect.flip(setCover(alice, item.id, pdf, "paper.pdf"))).message).toBe("A cover has to be an image.")
        const { item: note } = yield* library.saveNote(alice, { note: "Pack a towel" })
        expect((yield* Effect.flip(setCover(alice, note.id, png, "dot.png"))).message).toBe("Only links have a cover.")

        yield* library.trashItems(alice, [item.id])
        yield* library.deleteForever(alice, [item.id])
        expect(yield* files.purgeOrphans).toBe(1)
        expect((yield* Effect.flip(files.find(fileId)))._tag).toBe("NotFound")
      }))

    it.effect("removes stored files when their items are deleted for good", () =>
      Effect.gen(function*() {
        const files = yield* Files
        const library = yield* Library
        const { item } = yield* save(person, { file: png, name: "dot.png" })
        yield* library.trashItems(person, [item.id])
        yield* library.deleteForever(person, [item.id])
        expect(yield* files.purgeOrphans).toBe(1)
        expect((yield* Effect.flip(files.find(item.file!.id)))._tag).toBe("NotFound")
      }))

    it.effect("a file nothing knows goes after a day, since a new one may still be on its way in", () =>
      Effect.gen(function*() {
        const files = yield* Files
        const { item } = yield* save(person, { file: png, name: "falls.png" })
        yield* (yield* FileStorage).put("alice/stray.png", png, "image/png")
        const clock = yield* Clock.Clock
        // The bucket keeps real time, and moving the test's clock there would set off years of waiting jobs.
        const now = Date.now()
        const sweepIn = (hours: number) =>
          files.sweepStrays.pipe(Effect.provideService(Clock.Clock, Object.assign(Object.create(clock) as Clock.Clock, { currentTimeMillis: Effect.succeed(now + hours * 3_600_000) })))
        expect(yield* sweepIn(23)).toBe(0)
        expect(yield* sweepIn(25)).toBeGreaterThan(0)
        expect((yield* Effect.flip((yield* FileStorage).get("alice/stray.png")))._tag).toBe("StorageError")
        expect(yield* stored(item.file!.id)).toEqual(png)
      }))
  })
})
