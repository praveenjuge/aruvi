import { describe, expect, it, layer } from "@effect/vitest"
import { Effect, Ref, Stream } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { Storage } from "../src/account/Storage.ts"
import { FileStorage } from "../src/files/FileStorage.ts"
import { Files } from "../src/files/Files.ts"
import { fetchLink } from "../src/jobs/Worker.ts"
import { Library } from "../src/library/Library.ts"
import { archivePage, MAX_SNAPSHOT_SIZE } from "../src/snapshot/Archive.ts"
import { takeSnapshot } from "../src/snapshot/Snapshot.ts"
import { FilesBucket } from "../src/Platform.ts"
import { UserSettings } from "../src/UserSettings.ts"
import { fakeServer } from "./FakeServer.ts"
import { person, TestLibrary } from "./layers.ts"

const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
const font = Uint8Array.from([0x77, 0x4f, 0x46, 0x32, 9, 9, 9, 9])

const page = `<!doctype html><html><head>
  <meta charset="windows-1252">
  <meta http-equiv="refresh" content="600; url=https://evil.example/">
  <title>Coracles of Hogenakkal</title>
  <base href="https://evil.example/">
  <link rel="stylesheet" href="/site.css">
  <link rel="preload" href="/app.js" as="script">
  <script>document.title = "hacked"</script>
</head><body onload="steal()">
  <article>
    <h1>Coracles of Hogenakkal</h1>
    <p>Round boats of woven bamboo carry visitors close to the falls on the Kaveri river.</p>
    <p><img src="/boat.png" alt="A coracle"><img data-src="/lazy.png" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="Lazy"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="Dot"></p>
    <p><a href="/more" onclick="track()">More</a> <a href="javascript:alert(1)">Bad</a></p>
    <iframe src="/ad"></iframe>
    <svg><a xlink:href="javascript:alert(2)"><text>x</text></a></svg>
  </article>
</body></html>`

const serve = fakeServer(Effect.map(HttpServerRequest.HttpServerRequest, (request) => {
  switch (new URL(request.url, "http://localhost").pathname) {
    case "/site.css":
      return HttpServerResponse.text(`@import "/type.css"; h1 { background: url(boat.png) }`, { contentType: "text/css" })
    case "/type.css":
      return HttpServerResponse.text(`@font-face { font-family: Body; src: url("/fonts/body.woff2") }`, { contentType: "text/css" })
    case "/fonts/body.woff2":
      return HttpServerResponse.uint8Array(font, { contentType: "font/woff2" })
    case "/boat.png":
    case "/lazy.png":
      return HttpServerResponse.uint8Array(png, { contentType: "image/png" })
    default:
      return HttpServerResponse.text(page, { contentType: "text/html; charset=windows-1252" })
  }
}))

const snapshotHtml = (itemId: string) =>
  Effect.gen(function*() {
    const detail = yield* (yield* Library).getItem(itemId)
    if (detail.snapshot === null) return undefined
    const stored = yield* (yield* Files).find(detail.snapshot.fileId)
    const bucket = yield* FilesBucket
    const bytes = (yield* FileStorage).get(stored.key).pipe(Effect.flatMap(Stream.mkUint8Array))
    const inBucket = yield* Effect.promise(async () => new Response((await bucket.get(stored.key))!.body).arrayBuffer())
    return { detail, mimeType: stored.mimeType, inBucket: inBucket.byteLength, html: new TextDecoder().decode(yield* bytes) }
  })

describe("page snapshots", () => {
  it.effect("stay within the size budget, leaving out what doesn't fit", () =>
    Effect.gen(function*() {
      const big = new Uint8Array(1.5 * 1024 * 1024).fill(7)
      const html = `<html><body>${Array.from({ length: 12 }, (_, i) => `<img src="/${i}.png">`).join("")}</body></html>`
      const result = yield* archivePage(html, "https://example.com/", (url) =>
        Effect.succeed({ url, status: 200, contentType: "image/png", body: big }))
      const text = new TextDecoder().decode(result)
      const inlined = text.match(/src="data:image\/png;base64,/g)?.length ?? 0
      expect(result.byteLength).toBeLessThanOrEqual(MAX_SNAPSHOT_SIZE)
      expect(inlined).toBeGreaterThan(0)
      expect(inlined).toBeLessThan(12)
      expect(text).toContain(`src="https://example.com/11.png"`)
    }))

  const snapshotOf = (html: string, sheets: Record<string, string | Uint8Array> = {}) =>
    archivePage(html, "https://example.com/", (url) => {
      const body = sheets[new URL(url).pathname]!
      return Effect.succeed({ url, status: 200, contentType: typeof body === "string" ? "text/css" : "image/png", body: typeof body === "string" ? new TextEncoder().encode(body) : body })
    }).pipe(Effect.map((bytes) => new TextDecoder().decode(bytes)))

  it.effect("keep no script that hides in a stylesheet, a comment or an animation", () =>
    Effect.gen(function*() {
      const escape = `p::after { content: "</style><script>one()</script>" }`
      const text = yield* snapshotOf(`<html><head><link rel="stylesheet" href="/a.css"></head><body>
        <svg><style>@import "/a.css";</style><a href="#x"><animate attributeName="href" values="javascript:two()"/><animate attributeName="opacity" values="0;1"/></a></svg>
        <!-- x --!><script>three()</script> --><p>Kept</p></body></html>`, { "/a.css": escape })
      expect(text).not.toMatch(/<script|two\(|three\(/)
      expect(text.match(/<\/style>/g)).toHaveLength(2)
      expect(text).toContain(String.raw`content: "\3c /style>\3c script>one()\3c /script>"`)
      expect(text).toContain(`attributeName="opacity"`)
      expect(text).toContain("<p>Kept</p>")
    }))

  it.effect("read a hostile stylesheet in one go, and no more of them than a page needs", () =>
    Effect.gen(function*() {
      const started = performance.now()
      for (const part of ["url(a", "@import a", "url('a", "@import url("]) yield* snapshotOf(`<html><head><link rel="stylesheet" href="/a.css"></head></html>`, { "/a.css": part.repeat(20_000) })
      expect(performance.now() - started).toBeLessThan(2000)
      const text = yield* snapshotOf(`<html><head>${`<link rel="stylesheet" href="/a.css">`.repeat(200)}</head></html>`, { "/a.css": "b{top:0}" })
      expect(text.match(/b\{top:0\}/g)).toHaveLength(60)
    }))

  it.effect("count a picture each time a page repeats it", () =>
    Effect.gen(function*() {
      const text = yield* snapshotOf(`<html><body>${`<img src="/a.png">`.repeat(100)}</body></html>`, { "/a.png": new Uint8Array(1024 * 1024) })
      expect(text.length).toBeLessThan(MAX_SNAPSHOT_SIZE)
    }))

  layer(TestLibrary, { buildPerTest: true })((it) => {
    it.effect("keeps a self-contained copy of a saved page without its scripts", () =>
      Effect.gen(function*() {
        const server = yield* serve
        const library = yield* Library
        const { item } = yield* library.saveLink(person, { url: `${server}/coracles` })
        yield* fetchLink({ itemId: item.id }, 1, 3)
        expect((yield* library.getItem(item.id)).snapshot).toBeNull()
        yield* takeSnapshot({ itemId: item.id }, 1, 3)

        const saved = (yield* snapshotHtml(item.id))!
        expect(saved.mimeType).toBe("text/html")
        expect(saved.detail.snapshot!.size).toBe(new TextEncoder().encode(saved.html).byteLength)
        const html = saved.html
        expect(html).toContain("Round boats of woven bamboo")
        expect(html).toMatch(/^<!DOCTYPE html><html><head><meta charset="utf-8"><meta content="default-src 'none'; img-src data:;[^"]*" http-equiv="Content-Security-Policy"><meta content="no-referrer" name="referrer"><!-- Saved by Aruvi from http/)
        for (const gone of ["<script", "onload", "onclick", "javascript:", "<iframe", "evil.example", "<base", "app.js", "windows-1252"]) {
          expect(html).not.toContain(gone)
        }
        expect(html).toContain(`<img src="data:image/png;base64,`)
        expect(html).toContain(`<img src="data:image/png;base64,iVBORw0KGgoBAgME" alt="Lazy">`)
        expect(html).toContain(`<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="Dot">`)
        expect(html).toContain(`url("data:font/woff2;base64,`)
        expect(html).toContain(`h1 { background: url("data:image/png;base64,`)
        expect(html).not.toContain("<link")
        expect(html).toContain(`<a href="${server}/more">More</a>`)

        const fileId = saved.detail.snapshot!.fileId

        yield* takeSnapshot({ itemId: item.id }, 1, 3)
        const again = (yield* snapshotHtml(item.id))!
        expect(again.detail.snapshot!.fileId).not.toBe(fileId)
        expect(again.detail.file).toBeNull()
        expect(yield* (yield* Files).purgeOrphans).toBe(1)

        expect(again.inBucket).toBeLessThan(again.detail.snapshot!.size)
        const usage = yield* Storage.use((s) => s.usage).pipe(Effect.provide(Storage.layer))
        expect(usage.snapshots).toEqual({ count: 1, bytes: again.inBucket })
        expect(usage.files.count).toBe(0)
      }))

    it.effect("uses the page its text was just read from, and asks for it again only later", () =>
      Effect.gen(function*() {
        const asked = yield* Ref.make(0)
        const server = yield* fakeServer(Ref.update(asked, (n) => n + 1).pipe(
          Effect.as(HttpServerResponse.text("<!doctype html><title>Falls</title><article><p>Round boats go close to the falls, all day long.</p></article>", { contentType: "text/html" }))
        ))
        const { item } = yield* (yield* Library).saveLink(person, { url: `${server}/post` })
        yield* fetchLink({ itemId: item.id }, 1, 3)
        yield* takeSnapshot({ itemId: item.id }, 1, 3)
        expect((yield* snapshotHtml(item.id))!.html).toContain("Round boats")
        expect(yield* Ref.get(asked)).toBe(1)
        yield* takeSnapshot({ itemId: item.id }, 1, 3)
        expect(yield* Ref.get(asked)).toBe(2)
      }))

    it.effect("takes none when the person turned snapshots off", () =>
      Effect.gen(function*() {
        const server = yield* serve
        yield* (yield* UserSettings).update(person, { snapshots: false })
        const library = yield* Library
        const { item } = yield* library.saveLink(person, { url: `${server}/coracles` })
        yield* fetchLink({ itemId: item.id }, 1, 3)
        yield* takeSnapshot({ itemId: item.id }, 1, 3)
        expect((yield* library.getItem(item.id)).snapshot).toBeNull()
      }))
  })
})
