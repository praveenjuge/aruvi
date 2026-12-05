import { describe, expect, it, layer } from "@effect/vitest"
import { Effect } from "effect"
import { tidyMarkdown } from "../src/extract/Extract.ts"
import { isPrivateAddress } from "../src/extract/SafeFetch.ts"
import { InstanceSettings } from "../src/InstanceSettings.ts"
import { fetchLink } from "../src/jobs/Worker.ts"
import { Library } from "../src/library/Library.ts"
import { person, TestLibrary } from "./layers.ts"

const article = `<!doctype html><html><head>
  <title>Waterfalls of Tamil Nadu | Travel</title>
  <meta property="og:image" content="/images/cover.jpg">
  <meta property="og:site_name" content="Travel Notes">
  <link rel="icon" href="/icon.png">
</head><body>
  <nav><a href="/">Home</a><a href="/about">About</a></nav>
  <article>
    <h1>Waterfalls of Tamil Nadu</h1>
    <p>Courtallam is known as the spa of South India. Its waters run strongest during the monsoon.</p>
    <p>Hogenakkal sits on the Kaveri river, where coracles carry visitors close to the falls.</p>
    <p><img src="/images/falls.jpg" alt="Falls"></p>
  </article>
  <footer>Copyright</footer>
</body></html>`

const serve = Effect.acquireRelease(
  Effect.sync(() =>
    Bun.serve({
      port: 0,
      fetch: (request) =>
        new URL(request.url).pathname === "/redirect"
          ? Response.redirect("/article", 302)
          : new Response(article, { headers: { "content-type": "text/html; charset=utf-8" } })
    })
  ),
  (server) => Effect.promise(() => server.stop(true))
)

describe("fetching links", () => {
  it.effect("refuses private network addresses", () =>
    Effect.sync(() => {
      expect(isPrivateAddress("127.0.0.1")).toBe(true)
      expect(isPrivateAddress("10.1.2.3")).toBe(true)
      expect(isPrivateAddress("::ffff:192.168.1.1")).toBe(true)
      expect(isPrivateAddress("fd00::1")).toBe(true)
      expect(isPrivateAddress("93.184.216.34")).toBe(false)
      expect(isPrivateAddress("2606:4700::1111")).toBe(false)
    }))

  layer(TestLibrary, { buildPerTest: true })((it) => {
    it.effect("stores clean text, title, image and site, and makes them searchable", () =>
      Effect.gen(function*() {
        const server = yield* serve
        const library = yield* Library
        yield* (yield* InstanceSettings).update({ allowPrivateNetworkFetch: true })
        const { item } = yield* library.saveLink(person("alice"), { url: `http://127.0.0.1:${server.port}/redirect` })
        yield* fetchLink({ userId: "alice", itemId: item.id }, 1, 3)
        const detail = yield* library.getItem("alice", item.id)
        expect(detail.fetchStatus).toBe("ok")
        expect(detail.title).toBe("Waterfalls of Tamil Nadu")
        expect(detail.siteName).toBe("Travel Notes")
        expect(detail.previewImageUrl).toBe(`http://127.0.0.1:${server.port}/images/cover.jpg`)
        expect(detail.faviconUrl).toBe(`http://127.0.0.1:${server.port}/icon.png`)
        expect(detail.content).toContain("coracles carry visitors")
        expect(detail.content).toContain(`http://127.0.0.1:${server.port}/images/falls.jpg`)
        expect(detail.content).not.toContain("Copyright")
        const found = yield* library.search("alice", { query: "coracle" })
        expect(found.items.map((i) => i.id)).toEqual([item.id])
      }))

    it.effect("marks the item when the page is on a private network", () =>
      Effect.gen(function*() {
        const server = yield* serve
        const library = yield* Library
        const { item } = yield* library.saveLink(person("alice"), { url: `http://127.0.0.1:${server.port}/article` })
        yield* fetchLink({ userId: "alice", itemId: item.id }, 1, 3)
        const detail = yield* library.getItem("alice", item.id)
        expect(detail.fetchStatus).toBe("failed")
        expect(detail.fetchError).toContain("private network")
      }))
  })
})

describe("tidying markdown", () => {
  it.effect("turns leftover HTML tables into markdown tables", () =>
    Effect.sync(() => {
      const out = tidyMarkdown("Intro\n\n<table><tbody><tr><th colspan=\"2\">Climate</th></tr><tr><th>Month</th><th>Rain | mm</th></tr><tr><td>Jan</td><td>20</td></tr></tbody></table>\n\nEnd <span>x</span>")
      expect(out).toBe("Intro\n\n| Climate |  |\n| --- | --- |\n| Month | Rain \\| mm |\n| Jan | 20 |\n\nEnd x")
    }))
})
