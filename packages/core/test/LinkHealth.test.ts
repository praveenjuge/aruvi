import { expect, layer } from "@effect/vitest"
import { Effect, Ref } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { TestClock } from "effect/testing"
import { SafeFetch } from "../src/extract/SafeFetch.ts"
import { waybackCopy, WaybackHosts, waybackTimestamp } from "../src/extract/Wayback.ts"
import { fetchLink } from "../src/jobs/Worker.ts"
import { Library } from "../src/library/Library.ts"
import { checkLinks } from "../src/library/LinkHealth.ts"
import { fakeServer } from "./FakeServer.ts"
import { person, TestLibrary, TestLibraryOnTestClock } from "./layers.ts"

const alice = person("alice")
const day = 24 * 60 * 60 * 1000

const page = (words: string) => `<!doctype html><html><head><title>Members only</title></head><body><article>
  <h1>Members only</h1><p>${words}</p><p>The rest of the story goes on for a while, so there's enough here to read as an article.</p>
</article></body></html>`

layer(TestLibrary, { buildPerTest: true })("Page HTML from the browser", (it) => {
  it.effect("is read instead of fetching the page, also when the page is saved again", () =>
    Effect.gen(function*() {
      const library = yield* Library
      // Nothing answers at this address, so the text can only come from the HTML.
      const url = "https://members.invalid/story"
      const { item } = yield* library.saveLink(alice, { url, html: page("Signed-in readers see the whole of it.") })
      yield* fetchLink({ userId: "alice", itemId: item.id }, 1, 3)
      const first = yield* library.getItem("alice", item.id)
      expect(first).toMatchObject({ fetchStatus: "ok", title: "Members only", archiveUrl: null, brokenAt: null })
      expect(first.content).toContain("Signed-in readers")

      const again = yield* library.saveLink(alice, { url, html: page("An updated story.") })
      expect(again.merged).toBe(true)
      expect(again.item.fetchStatus).toBe("pending")
      yield* fetchLink({ userId: "alice", itemId: item.id }, 1, 3)
      expect((yield* library.getItem("alice", item.id)).content).toContain("An updated story.")
      // Bob can't reach Alice's item.
      expect((yield* Effect.flip(library.getItem("bob", item.id)))._tag).toBe("NotFound")
    }))

  it.effect("the Wayback Machine's copy closest to the save is read through its availability API", () =>
    Effect.gen(function*() {
      const asked = yield* Ref.make<Array<string>>([])
      const server = yield* fakeServer(Effect.gen(function*() {
        const request = yield* HttpServerRequest.HttpServerRequest
        const url = new URL(request.url, "http://localhost")
        yield* Ref.update(asked, (all) => [...all, `${url.pathname}${url.search}`])
        if (url.pathname === "/wayback/available") {
          return url.searchParams.get("url") === "https://gone.example/a"
            ? HttpServerResponse.jsonUnsafe({ archived_snapshots: { closest: { available: true, status: "200", timestamp: "20240102030405", url: "x" } } })
            : HttpServerResponse.jsonUnsafe({ archived_snapshots: {} })
        }
        return HttpServerResponse.text(page("From the archive."), { contentType: "text/html" })
      }))
      const { get } = yield* SafeFetch
      const at = Date.UTC(2024, 0, 2, 3, 4, 5)
      expect(waybackTimestamp(at)).toBe("20240102030405")
      const hosts = { api: server, web: server }
      const copy = yield* waybackCopy(get, "https://gone.example/a", at).pipe(Effect.provideService(WaybackHosts, hosts))
      expect(copy.archiveUrl).toBe(`${server}/web/20240102030405/https://gone.example/a`)
      expect(new TextDecoder().decode(copy.page.body)).toContain("From the archive.")
      expect((yield* Ref.get(asked))[1]).toBe("/web/20240102030405id_/https://gone.example/a")
      const none = yield* Effect.flip(waybackCopy(get, "https://never.example/", at).pipe(Effect.provideService(WaybackHosts, hosts)))
      expect(none.message).toBe("The Wayback Machine has no copy of this page.")

      // Through the fetch job: the copy's text is stored with where it came from, and no snapshot of a gone page.
      const library = yield* Library
      const { item } = yield* library.saveLink(alice, { url: "https://gone.example/a" })
      yield* library.refetchItems(alice, [item.id], "wayback")
      yield* fetchLink({ userId: "alice", itemId: item.id }, 1, 3).pipe(Effect.provideService(WaybackHosts, hosts))
      const detail = yield* library.getItem("alice", item.id)
      expect(detail).toMatchObject({ fetchStatus: "ok", archiveUrl: `${server}/web/20240102030405/https://gone.example/a` })
      expect(detail.content).toContain("From the archive.")
      const { item: lost } = yield* library.saveLink(alice, { url: "https://never.example/" })
      yield* library.refetchItems(alice, [lost.id], "wayback")
      yield* fetchLink({ userId: "alice", itemId: lost.id }, 1, 3).pipe(Effect.provideService(WaybackHosts, hosts))
      expect(yield* library.getItem("alice", lost.id)).toMatchObject({ fetchStatus: "failed", fetchError: "The Wayback Machine has no copy of this page." })
    }))

  it.effect("asking for the Wayback copy is logged, can't be undone, and only works on links", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const { item } = yield* library.saveLink(alice, { url: "https://gone.example/a", title: "Old post" })
      const change = yield* library.refetchItems(alice, [item.id], "wayback")
      expect(change).toEqual({ activityId: null, summary: "Reading “Old post” from the Wayback Machine" })
      expect((yield* library.getItem("alice", item.id)).fetchStatus).toBe("pending")
      const { item: note } = yield* library.saveNote(alice, { note: "A note" })
      expect((yield* Effect.flip(library.refetchItems(alice, [note.id], "wayback")))._tag).toBe("BadRequest")
    }))
})

layer(TestLibraryOnTestClock, { buildPerTest: true })("Link health", (it) => {
  it.effect("a page gone two checks in a row marks the link broken, and one that answers again clears it", () =>
    Effect.gen(function*() {
      const status = yield* Ref.make(200)
      const server = yield* fakeServer(Effect.map(Ref.get(status), (code) =>
        code === 200 ? HttpServerResponse.text(page("Here."), { contentType: "text/html" }) : HttpServerResponse.empty({ status: code })))
      const library = yield* Library
      const { item } = yield* library.saveLink(alice, { url: `${server}/post` })
      const { item: other } = yield* library.saveLink(person("bob"), { url: `${server}/post` })
      yield* fetchLink({ userId: "alice", itemId: item.id }, 1, 3)
      yield* fetchLink({ userId: "bob", itemId: other.id }, 1, 3)

      // New links wait a month for their first check.
      expect((yield* checkLinks()).checked).toBe(0)
      yield* TestClock.adjust(31 * day)
      expect(yield* checkLinks()).toEqual({ checked: 2, broken: 0 })
      expect((yield* checkLinks()).checked).toBe(0)

      // A first miss looks again a day later; a second marks it broken.
      yield* TestClock.adjust(31 * day)
      yield* Ref.set(status, 404)
      expect(yield* checkLinks()).toEqual({ checked: 2, broken: 0 })
      expect((yield* library.getItem("alice", item.id)).brokenAt).toBeNull()
      yield* TestClock.adjust(1 * day)
      expect(yield* checkLinks()).toEqual({ checked: 2, broken: 2 })
      const broken = yield* library.getItem("alice", item.id)
      expect(broken.brokenAt).toBe(63 * day)
      expect((yield* library.search("alice", { query: "is:broken" })).items.map((i) => i.id)).toEqual([item.id])
      expect((yield* library.search("alice", { query: "-is:broken" })).total).toBe(0)
      expect((yield* library.search("bob", { query: "is:broken" })).items.map((i) => i.id)).toEqual([other.id])

      // A site that's only down doesn't count either way.
      yield* TestClock.adjust(31 * day)
      yield* Ref.set(status, 503)
      yield* checkLinks()
      expect((yield* library.getItem("alice", item.id)).brokenAt).toBe(63 * day)

      yield* TestClock.adjust(31 * day)
      yield* Ref.set(status, 200)
      yield* checkLinks()
      expect((yield* library.getItem("alice", item.id)).brokenAt).toBeNull()
    }))

  it.effect("a site whose name no longer exists counts as gone, as Cloudflare tells it", () =>
    Effect.gen(function*() {
      const answer = yield* Ref.make("error code: 1016")
      const server = yield* fakeServer(Effect.map(Ref.get(answer), (text) => HttpServerResponse.text(text, { status: 530 })))
      const library = yield* Library
      const { item } = yield* library.saveLink(alice, { url: `${server}/post` })
      yield* fetchLink({ userId: "alice", itemId: item.id }, 3, 3)
      expect((yield* library.getItem("alice", item.id)).fetchError).toBe("That site's address couldn't be found.")
      yield* TestClock.adjust(31 * day)
      expect(yield* checkLinks()).toEqual({ checked: 1, broken: 0 })
      yield* TestClock.adjust(1 * day)
      expect(yield* checkLinks()).toEqual({ checked: 1, broken: 1 })

      // Cloudflare answers 530 for other trouble too, which may pass.
      const { item: other } = yield* library.saveLink(alice, { url: `${server}/other` })
      yield* fetchLink({ userId: "alice", itemId: other.id }, 3, 3)
      yield* Ref.set(answer, "error code: 1033")
      yield* TestClock.adjust(31 * day)
      yield* checkLinks()
      yield* TestClock.adjust(31 * day)
      yield* checkLinks()
      expect((yield* library.getItem("alice", other.id)).brokenAt).toBeNull()
    }))
})
