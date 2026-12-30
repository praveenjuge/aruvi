import { describe, expect, it, layer } from "@effect/vitest"
import { Effect, Stream } from "effect"
import { HttpServerResponse } from "effect/http"
import { Storage } from "../src/account/Storage.ts"
import { sniffFile } from "../src/files/FileTypes.ts"
import { FileStorage } from "../src/files/FileStorage.ts"
import { Files, type SaveFileInput } from "../src/files/Files.ts"
import { makeWorkersAi, WorkersAi } from "../src/ai/WorkersAi.ts"
import { extractFile, fetchLink } from "../src/jobs/Worker.ts"
import type { Caller } from "../src/library/Changes.ts"
import { Library } from "../src/library/Library.ts"
import { fakeServer } from "./FakeServer.ts"
import { person, purgeDeleted, TestLibrary } from "./layers.ts"
import { pdf } from "./pdf.ts"

const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])

type Saving = Omit<SaveFileInput, "file"> & { readonly file: Uint8Array }
const add = (caller: Caller, bytes: Uint8Array) => Files.use((files) => files.add(caller.userId, Stream.succeed(bytes)))
const save = (caller: Caller, input: Saving) =>
  Effect.flatMap(add(caller, input.file), (file) => Files.use((files) => files.save(caller, { ...input, file })))
const stored = Effect.fnUntraced(function*(userId: string, fileId: string) {
  const { key } = yield* (yield* Files).find(userId, fileId)
  return yield* Stream.mkUint8Array(yield* (yield* FileStorage).get(key))
})
const setCover = (caller: Caller, itemId: string, bytes: Uint8Array, name: string) =>
  Effect.flatMap(add(caller, bytes), (file) => Files.use((files) => files.setCover(caller, itemId, file, name)))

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
        const { item, change } = yield* save(person("alice"), { file: pdf, name: "river-trip.pdf", tags: ["Trips"] })
        expect(item).toMatchObject({ type: "pdf", title: "river trip", file: { mimeType: "application/pdf" }, tags: [{ name: "trips" }] })
        expect(change.summary).toBe("Saved the PDF “river trip”")
        yield* extractFile({ userId: "alice", itemId: item.id }, 1, 3)
        const detail = yield* library.getItem("alice", item.id)
        expect(detail.fetchStatus).toBe("ok")
        expect(detail.content).toContain("Hogenakkal coracles")
        expect((yield* library.search("alice", { query: "coracles" })).items.map((i) => i.id)).toEqual([item.id])
        expect(yield* stored("alice", item.file!.id)).toEqual(pdf)
        expect((yield* Effect.flip(files.find("bob", item.file!.id)))._tag).toBe("NotFound")
      }))

    it.effect("tries a PDF again when Cloudflare is down, and says so when it stays down", () =>
      Effect.gen(function*() {
        const library = yield* Library
        const { item } = yield* save(person("alice"), { file: pdf, name: "river-trip.pdf" })
        const down = makeWorkersAi({ run: () => Promise.reject(new Error("down")), toMarkdown: () => Promise.reject(new Error("down")) })
        const attempt = (n: number) => extractFile({ userId: "alice", itemId: item.id }, n, 2).pipe(Effect.provideService(WorkersAi, down))
        expect((yield* Effect.flip(attempt(1)))._tag).toBe("PdfFailed")
        expect((yield* library.getItem("alice", item.id)).fetchStatus).toBe("pending")
        yield* attempt(2)
        expect(yield* library.getItem("alice", item.id)).toMatchObject({ fetchStatus: "failed", fetchError: "Cloudflare couldn't read the PDF just now." })
      }))

    it.effect("doesn't try a damaged PDF again", () =>
      Effect.gen(function*() {
        const { item } = yield* save(person("alice"), { file: new TextEncoder().encode("%PDF-1.4 torn"), name: "torn.pdf" })
        yield* extractFile({ userId: "alice", itemId: item.id }, 1, 3)
        expect(yield* (yield* Library).getItem("alice", item.id)).toMatchObject({ fetchStatus: "failed", fetchError: "The PDF couldn't be read." })
      }))

    it.effect("counts a person's files and trash in their storage", () =>
      Effect.gen(function*() {
        const library = yield* Library
        const storage = { usage: (userId: string) => Storage.use((s) => s.usage(userId)).pipe(Effect.provide(Storage.layer)) }
        const empty = yield* storage.usage("alice")
        expect(empty).toMatchObject({ items: { count: 0, bytes: 0 }, files: { count: 0, bytes: 0 }, trash: { count: 0, bytes: 0 }, total: 0 })
        const { item } = yield* save(person("alice"), { file: png, name: "dot.png" })
        yield* save(person("bob"), { file: pdf, name: "bob.pdf" })
        const saved = yield* storage.usage("alice")
        expect(saved).toMatchObject({ items: { count: 1 }, files: { count: 1, bytes: png.byteLength }, trash: { count: 0 } })
        expect(saved.total).toBeGreaterThanOrEqual(png.byteLength)
        yield* library.trashItems(person("alice"), [item.id])
        const trashed = yield* storage.usage("alice")
        expect(trashed.trash.count).toBe(1)
        expect(trashed.trash.bytes).toBe(trashed.items.bytes + png.byteLength)
      }))

    it.effect("refuses files that aren't images or PDFs", () =>
      Effect.gen(function*() {
        const error = yield* Effect.flip(save(person("alice"), { file: new TextEncoder().encode("hello"), name: "a.txt" }))
        expect(error.message).toBe("Aruvi saves images and PDFs. That file is neither.")
      }))

    it.effect("turns a saved link to a PDF into a PDF item", () =>
      Effect.gen(function*() {
        const server = yield* fakeServer(Effect.succeed(HttpServerResponse.uint8Array(pdf, { contentType: "application/pdf" })))
        const library = yield* Library
        const { item } = yield* library.saveLink(person("alice"), { url: `${server}/papers/monsoon-study.pdf` })
        yield* fetchLink({ userId: "alice", itemId: item.id }, 1, 3)
        yield* extractFile({ userId: "alice", itemId: item.id }, 1, 3)
        const detail = yield* library.getItem("alice", item.id)
        expect(detail).toMatchObject({ type: "pdf", title: "monsoon study", fetchStatus: "ok", file: { mimeType: "application/pdf" } })

        // A second try, as after a restart, doesn't leave a file that nothing points to.
        const files = yield* Files
        const again = yield* add(person("alice"), pdf)
        yield* files.attachToLink("alice", item.id, again, `${server}/papers/monsoon-study.pdf`)
        expect((yield* library.getItem("alice", item.id)).file).toEqual(detail.file)
        expect((yield* Effect.flip((yield* FileStorage).get(again.key)))._tag).toBe("StorageError")
      }))

    it.effect("uploads a link's cover, keeps it through undo and redo, and removes it with the link", () =>
      Effect.gen(function*() {
        const files = yield* Files
        const library = yield* Library
        const alice = person("alice")
        const { item } = yield* library.saveLink(alice, { url: "https://example.com/kaveri" })
        const { item: covered, change } = yield* setCover(alice, item.id, png, "kaveri.png")
        expect(change.summary).toBe("Changed the cover of “https://example.com/kaveri”")
        expect(covered.file).toBeNull()
        const fileId = covered.coverUrl!.replace("/api/v1/files/", "")
        expect(yield* stored("alice", fileId)).toEqual(png)
        yield* library.undo(alice, change.activityId!)
        expect((yield* library.getItem("alice", item.id)).coverUrl).toBeNull()
        // An undone cover stays stored, so redo can bring it back.
        expect(yield* files.purgeOrphans).toBe(0)
        yield* library.redo(alice, change.activityId!)
        expect((yield* library.getItem("alice", item.id)).coverUrl).toBe(covered.coverUrl)

        expect((yield* Effect.flip(setCover(alice, item.id, pdf, "paper.pdf"))).message).toBe("A cover has to be an image.")
        const { item: note } = yield* library.saveNote(alice, { note: "Pack a towel" })
        expect((yield* Effect.flip(setCover(alice, note.id, png, "dot.png"))).message).toBe("Only links have a cover.")

        yield* library.trashItems(alice, [item.id])
        yield* library.deleteForever(alice, [item.id])
        yield* purgeDeleted(1)
        expect((yield* Effect.flip(files.find("alice", fileId)))._tag).toBe("NotFound")
      }))

    it.effect("removes stored files when their items are deleted for good", () =>
      Effect.gen(function*() {
        const files = yield* Files
        const library = yield* Library
        const { item } = yield* save(person("alice"), { file: png, name: "dot.png" })
        yield* library.trashItems(person("alice"), [item.id])
        yield* library.deleteForever(person("alice"), [item.id])
        yield* purgeDeleted(1)
        expect((yield* Effect.flip(files.find("alice", item.file!.id)))._tag).toBe("NotFound")
      }))
  })
})
