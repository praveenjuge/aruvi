import { describe, expect, it as test, layer } from "@effect/vitest"
import { Effect, Ref } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { Feeds } from "../src/feeds/Feeds.ts"
import { discoverFeed, parseFeed } from "../src/feeds/Parse.ts"
import { pullInFor } from "../src/feeds/PullIns.ts"
import { Library } from "../src/library/Library.ts"
import { Shares } from "../src/shares/Shares.ts"
import { fakeServer } from "./FakeServer.ts"
import { person, TestLibrary } from "./layers.ts"

const alice = person

const rss = (entries: ReadonlyArray<number>) => `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Tom &amp; Co</title><link>https://example.com/</link>
<atom:link href="https://example.com/feed" rel="self"/>
${entries.map((n) => `<item><title><![CDATA[Post <b>${n}</b> & more]]></title><link>https://example.com/post-${n}</link><guid isPermaLink="false">post-${n}</guid></item>`).join("\n")}
</channel></rss>`

describe("parseFeed", () => {
  test("reads RSS, Atom and RDF entries, and finds a site's feed", () => {
    const parsed = parseFeed(rss([2, 1]), "https://example.com/feed")
    expect(parsed).toEqual({
      title: "Tom & Co",
      entries: [
        { key: "post-2", url: "https://example.com/post-2", title: "Post 2 & more" },
        { key: "post-1", url: "https://example.com/post-1", title: "Post 1 & more" }
      ]
    })

    const atom = parseFeed(`<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title type="text">Notes</title>
      <entry><title>One &#8212; two</title><id>tag:x,1</id><link rel="edit" href="/edit/1"/><link rel="alternate" href="/notes/1"/>
        <source><title>Elsewhere</title></source></entry>
      <entry><title>Bad</title><id>tag:x,2</id><link href="javascript:alert(1)"/></entry>
    </feed>`, "https://notes.example/atom.xml")
    expect(atom).toEqual({ title: "Notes", entries: [{ key: "tag:x,1", url: "https://notes.example/notes/1", title: "One — two" }] })

    const rdf = parseFeed(`<rdf:RDF><channel><title>Old</title></channel><item rdf:about="https://old.example/a"><title>A</title></item></rdf:RDF>`, "https://old.example/")
    expect(rdf?.entries).toEqual([{ key: "https://old.example/a", url: "https://old.example/a", title: "A" }])

    expect(parseFeed("<html><body>Hi</body></html>", "https://example.com/")).toBeUndefined()
    expect(discoverFeed(`<head><link rel="stylesheet" href="/a.css"><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head>`, "https://example.com/blog/"))
      .toBe("https://example.com/feed.xml")
  })
})

test("a hostile feed is read in one go, and its titles can't command a terminal", () => {
  const started = performance.now()
  for (const part of ["<item>", "<item><title>", "<source ", "<![CDATA[", "<", "<guid "]) {
    parseFeed(`<rss><item><title>${part.repeat(100_000)}</title></item>`, "https://example.com/")
    parseFeed(`<rss>${part.repeat(100_000)}`, "https://example.com/")
  }
  expect(performance.now() - started).toBeLessThan(2000)
  const [entry] = parseFeed("<rss><item><title>a&#27;[2J\u009bb&#8;</title><link>https://example.com/1</link></item></rss>", "https://example.com/")!.entries
  expect(entry?.title).toBe("a[2Jb")
})

layer(TestLibrary, { buildPerTest: true })("Feeds", (it) => {
  it.effect("following a feed saves its latest entries, later checks save new ones once, and saves can be undone", () =>
    Effect.gen(function*() {
      const posts = yield* Ref.make([5, 4, 3, 2, 1])
      const server = yield* fakeServer(Effect.gen(function*() {
        const request = yield* HttpServerRequest.HttpServerRequest
        const path = new URL(request.url, "http://localhost").pathname
        if (path === "/") return HttpServerResponse.text(`<link rel="alternate" type="application/atom+xml" href="/feed">`, { contentType: "text/html" })
        return HttpServerResponse.text(rss(yield* Ref.get(posts)), { contentType: "application/rss+xml" })
      }))
      const feeds = yield* Feeds
      const library = yield* Library
      yield* library.createFolder(alice, { name: "news" })

      const { feed, saved } = yield* feeds.add(alice, { url: `${server}/`, folder: "news", readLater: true })
      expect(saved).toBe(3)
      expect(feed).toMatchObject({ url: `${server}/feed`, title: "Tom & Co", readLater: true, saved: 3, lastError: null })
      expect((yield* Effect.flip(feeds.add(alice, { url: `${server}/feed` })))._tag).toBe("Conflict")

      const page = yield* library.search({ query: "" })
      expect(page.items.map((item) => item.url)).toEqual([5, 4, 3].map((n) => `https://example.com/post-${n}`))
      expect(page.items.every((item) => item.folderId === feed.folderId && item.readLaterAt !== null)).toBe(true)
      const { entries } = yield* library.listActivity({})
      expect(entries[0]).toMatchObject({ actorKind: "system", clientName: "Feed “Tom & Co”", summary: "Saved 3 links from “Tom & Co”" })

      expect((yield* feeds.check(feed.id)).saved).toBe(0)
      yield* Ref.set(posts, [7, 6, 5, 4, 3, 2, 1])
      const second = yield* feeds.check(feed.id)
      expect(second.saved).toBe(2)
      expect(second.feed.saved).toBe(5)

      const [latest] = (yield* library.listActivity({})).entries
      yield* library.undo(alice, latest!.id)
      expect((yield* feeds.check(feed.id)).saved).toBe(0)
      expect((yield* library.search({ query: "" })).total).toBe(3)

      yield* Ref.set(posts, [])
      yield* feeds.remove(alice, feed.id)
      expect(yield* feeds.list).toEqual([])
      expect((yield* library.search({ query: "" })).total).toBe(3)

      // Bringing it back doesn't save again what it had seen, and a folder that's gone is left out.
      const [stopped] = (yield* library.listActivity({})).entries
      expect(stopped).toMatchObject({ actorKind: "person", summary: "Stopped following “Tom & Co”" })
      yield* library.deleteFolder(alice, feed.folderId!)
      yield* library.undo(alice, stopped!.id)
      yield* Ref.set(posts, [8, 7, 6, 5, 4, 3, 2, 1])
      expect(yield* feeds.list).toMatchObject([{ id: feed.id, folderId: null, readLater: true, saved: 5 }])
      expect((yield* feeds.check(feed.id)).saved).toBe(1)

      yield* library.redo(alice, stopped!.id)
      yield* feeds.add(alice, { url: `${server}/feed` })
      yield* library.undo(alice, stopped!.id)
      expect(yield* feeds.list).toHaveLength(1)
    }))

  it.effect("a site with no feed is refused", () =>
    Effect.gen(function*() {
      const server = yield* fakeServer(Effect.succeed(HttpServerResponse.text("<p>Hello</p>", { contentType: "text/html" })))
      const error = yield* Effect.flip((yield* Feeds).add(alice, { url: server }))
      expect(error).toMatchObject({ _tag: "BadRequest", message: "Aruvi couldn't find a feed there." })
    }))
})

layer(TestLibrary, { buildPerTest: true })("Shares", (it) => {
  it.effect("a link shows an item, a folder or a tag to anyone until it's deleted or runs out", () =>
    Effect.gen(function*() {
      const shares = yield* Shares
      const library = yield* Library
      const { folder } = yield* library.createFolder(alice, { name: "reading" })
      const { item } = yield* library.saveLink(alice, { url: "https://example.com/a", title: "A post", note: "Worth it", folderId: folder.id, tags: ["Design"] })
      yield* library.saveLink(alice, { url: "https://example.com/b", title: "Not shared" })

      const one = yield* shares.create({ kind: "item", target: item.id })
      expect(one).toMatchObject({ kind: "item", target: item.id, label: "A post", expiresAt: null, viewedAt: null })
      expect(one.url).toMatch(/\/s\/alice-[\w-]{24}$/)
      const token = one.url.split("/s/")[1]!
      expect(yield* shares.view(token)).toMatchObject({ _tag: "Item", title: "A post", url: "https://example.com/a", note: "Worth it", highlights: [] })
      expect((yield* shares.list())[0]?.viewedAt).not.toBeNull()

      const byFolder = yield* shares.create({ kind: "folder", target: "reading", days: 7 })
      expect(byFolder).toMatchObject({ target: folder.id, label: "reading" })
      expect(byFolder.expiresAt).toBe(byFolder.createdAt + 7 * 24 * 60 * 60 * 1000)
      const list = yield* shares.view(byFolder.url.split("/s/")[1]!)
      expect(list).toMatchObject({ _tag: "List", kind: "folder", title: "reading", items: [{ title: "A post", url: "https://example.com/a" }] })

      const byTag = yield* shares.create({ kind: "tag", target: "#design" })
      expect(yield* shares.view(byTag.url.split("/s/")[1]!)).toMatchObject({ _tag: "List", kind: "tag", items: [{ title: "A post" }] })
      expect((yield* Effect.flip(shares.create({ kind: "tag", target: "nope" })))._tag).toBe("NotFound")

      expect(yield* shares.list({ kind: "item", target: item.id })).toHaveLength(1)

      yield* library.trashItems(alice, [item.id])
      expect((yield* Effect.flip(shares.view(token)))._tag).toBe("NotFound")
      yield* library.restoreItems(alice, [item.id])
      yield* shares.remove(one.id)
      expect((yield* Effect.flip(shares.view(token)))._tag).toBe("NotFound")
      expect((yield* Effect.flip(shares.view("short")))._tag).toBe("NotFound")
    }))
})

describe("pull-ins", () => {
  test("GitHub stars and Hacker News favourites are read from their public lists", () => {
    expect(pullInFor("https://example.com/feed")).toBeUndefined()
    expect(pullInFor("https://github.com/ada")).toBeUndefined()
    expect(pullInFor("https://github.com/stars/a..b")).toBeUndefined()
    const stars = pullInFor("https://www.github.com/stars/ada")!
    expect(pullInFor("https://github.com/ada?tab=stars")?.url).toBe(stars.url)
    expect(stars).toMatchObject({ url: "https://github.com/ada?tab=stars", fetchUrl: "https://api.github.com/users/ada/starred?per_page=100" })
    expect(stars.parse(JSON.stringify([
      { full_name: "effect-ts/effect", html_url: "https://github.com/effect-ts/effect", description: "Effect" },
      { full_name: "odd/one", html_url: "javascript:alert(1)" },
      { nope: true }
    ]))).toEqual({ title: "GitHub stars of ada", entries: [{ key: "effect-ts/effect", url: "https://github.com/effect-ts/effect", title: "effect-ts/effect" }] })
    expect(stars.parse("<html>rate limited</html>")).toBeUndefined()

    const hn = pullInFor("https://news.ycombinator.com/favorites?id=pg")!
    expect(hn.url).toBe("https://news.ycombinator.com/favorites?id=pg")
    expect(pullInFor("https://news.ycombinator.com/favorites?id=<x>")).toBeUndefined()
    const page = `<html><body><center><table id="hnmain">
      <tr class="athing submission" id="101"><td><span class="titleline"><a href="https://example.com/post">A post &amp; more</a><span class="sitebit"></span></span></td></tr>
      <tr class='athing submission' id='102'><td><span class='titleline'><a href='item?id=102'>Ask HN: What now?</a></span></td></tr>
    </table></center></body></html>`
    expect(hn.parse(page)).toEqual({
      title: "Hacker News favourites of pg",
      entries: [
        { key: "101", url: "https://example.com/post", title: "A post & more" },
        { key: "102", url: "https://news.ycombinator.com/item?id=102", title: "Ask HN: What now?" }
      ]
    })
    expect(hn.parse("No such user.")).toBeUndefined()
  })
})
