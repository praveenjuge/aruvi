import { describe, expect, it, layer } from "@effect/vitest"
import { Effect } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { extractPage, isYoutubeVideo, tidyMarkdown } from "../src/extract/Extract.ts"
import { SafeFetch } from "../src/extract/SafeFetch.ts"
import { fetchLink } from "../src/jobs/Worker.ts"
import { Library } from "../src/library/Library.ts"
import { fakeServer } from "./FakeServer.ts"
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

const serve = fakeServer(Effect.map(HttpServerRequest.HttpServerRequest, (request) =>
  new URL(request.url, "http://localhost").pathname === "/redirect"
    ? HttpServerResponse.redirect("/article", { status: 302 })
    : HttpServerResponse.text(article, { contentType: "text/html; charset=utf-8" })))

describe("fetching links", () => {
  layer(TestLibrary, { buildPerTest: true })((it) => {
    it.effect("stores clean text, title, image and site, and makes them searchable", () =>
      Effect.gen(function*() {
        const server = yield* serve
        const library = yield* Library
        const { item } = yield* library.saveLink(person, { url: `${server}/redirect` })
        yield* fetchLink({ itemId: item.id }, 1, 3)
        const detail = yield* library.getItem(item.id)
        expect(detail.fetchStatus).toBe("ok")
        expect(detail.title).toBe("Waterfalls of Tamil Nadu")
        expect(detail.siteName).toBe("Travel Notes")
        expect(detail.previewImageUrl).toBe(`${server}/images/cover.jpg`)
        expect(detail.faviconUrl).toBe(`${server}/icon.png`)
        expect(detail.content).toContain("coracles carry visitors")
        expect(detail.content).toContain(`${server}/images/falls.jpg`)
        expect(detail.content).not.toContain("Copyright")
        const found = yield* library.search({ query: "coracle" })
        expect(found.items.map((i) => i.id)).toEqual([item.id])
      }))

    it.effect("follows a page that only forwards to another, as a browser would, but not one that says so for browsers without scripts", () =>
      Effect.gen(function*() {
        const forward = (content: string) => `<meta http-equiv="Refresh" content="${content}">`
        const pages: Record<string, string> = {
          "/old": `<html><head><title>Moved</title>${forward("0; url=/older")}</head></html>`,
          "/older": `<html><head>${forward("1;URL='article'")}</head></html>`,
          "/article": article.replace("<head>", `<head><noscript>${forward("0; url=/plain")}</noscript>${forward("300")}${forward("60; url=/later")}`),
          "/circle": `<html><head>${forward("0; url=/round")}</head></html>`,
          "/round": `<html><head>${forward("0; url=/circle")}</head></html>`,
          "/elsewhere": `<html><head>${forward("0; url=javascript:alert(1)")}</head></html>`
        }
        const server = yield* fakeServer(Effect.map(HttpServerRequest.HttpServerRequest, (request) =>
          HttpServerResponse.text(pages[request.url] ?? "", { contentType: "text/html" })))
        const library = yield* Library
        const fetched = Effect.fnUntraced(function*(path: string) {
          const { item } = yield* library.saveLink(person, { url: `${server}${path}` })
          yield* fetchLink({ itemId: item.id }, 1, 1)
          return yield* library.getItem(item.id)
        })
        expect(yield* fetched("/old")).toMatchObject({
          fetchStatus: "ok",
          url: `${server}/old`,
          title: "Waterfalls of Tamil Nadu",
          previewImageUrl: `${server}/images/cover.jpg`
        })
        expect(yield* fetched("/circle")).toMatchObject({ fetchStatus: "failed", fetchError: "The page redirected too many times." })
        expect((yield* fetched("/elsewhere")).fetchStatus).toBe("failed")
      }))

    it.effect("fetches a link again, keeping the title and cover chosen for it", () =>
      Effect.gen(function*() {
        let page = article
        const server = yield* fakeServer(Effect.sync(() => HttpServerResponse.text(page, { contentType: "text/html" })))
        const library = yield* Library
        const { item } = yield* library.saveLink(person, { url: `${server}/article` })
        yield* fetchLink({ itemId: item.id }, 1, 3)
        yield* library.updateItem(person, item.id, { title: "Falls to visit", coverUrl: "https://images.example/kaveri.jpg" })
        page = article.replace("Hogenakkal sits on the Kaveri river", "Mettur dam holds back the Kaveri").replace("/images/cover.jpg", "/images/dam.jpg")
        const change = yield* library.refetchItems(person, [item.id])
        expect(change).toEqual({ activityId: null, summary: "Fetching “Falls to visit” again" })
        expect((yield* library.getItem(item.id)).fetchStatus).toBe("pending")
        yield* fetchLink({ itemId: item.id }, 1, 3)
        const detail = yield* library.getItem(item.id)
        expect(detail).toMatchObject({
          fetchStatus: "ok",
          title: "Falls to visit",
          coverUrl: "https://images.example/kaveri.jpg",
          previewImageUrl: `${server}/images/dam.jpg`
        })
        expect(detail.content).toContain("Mettur dam")
        expect(detail.content).not.toContain("Hogenakkal")
        const [entry] = (yield* library.listActivity({})).entries
        expect(entry).toMatchObject({ action: "refetch", canUndo: false, itemIds: [item.id] })
        const { item: note } = yield* library.saveNote(person, { note: "Pack a towel" })
        expect((yield* Effect.flip(library.refetchItems(person, [note.id]))).message).toBe("Only links can be fetched again.")
      }))

    it.effect("changing a link's address fetches the new page, and undo brings the old one back", () =>
      Effect.gen(function*() {
        const server = yield* fakeServer(Effect.map(HttpServerRequest.HttpServerRequest, (request) =>
          HttpServerResponse.text(
            request.url.startsWith("/moved") ? article.replace("Courtallam is known as", "Athirappilly is called") : article,
            { contentType: "text/html" }
          )))
        const library = yield* Library
        const alice = person
        const { item } = yield* library.saveLink(alice, { url: `${server}/article` })
        yield* fetchLink({ itemId: item.id }, 1, 3)
        const moved = yield* library.updateItem(alice, item.id, { url: `${server}/moved?utm_source=mail` })
        expect(moved.change.summary).toBe("Changed the address of “Waterfalls of Tamil Nadu”")
        expect(moved.item).toMatchObject({ url: `${server}/moved`, fetchStatus: "pending", siteName: null, previewImageUrl: null })
        yield* fetchLink({ itemId: item.id }, 1, 3)
        expect((yield* library.getItem(item.id)).content).toContain("Athirappilly")
        expect((yield* library.findLink(`${server}/moved`))?.id).toBe(item.id)
        const { item: other } = yield* library.saveLink(alice, { url: `${server}/other` })
        const taken = yield* Effect.flip(library.updateItem(alice, other.id, { url: `${server}/moved/` }))
        expect(taken).toMatchObject({ _tag: "Conflict", message: "That address is already saved as “Waterfalls of Tamil Nadu”." })

        yield* library.undo(alice, moved.change.activityId!)
        const back = yield* library.getItem(item.id)
        expect(back).toMatchObject({ url: `${server}/article`, siteName: "Travel Notes", fetchStatus: "pending" })
        yield* fetchLink({ itemId: item.id }, 1, 3)
        expect((yield* library.getItem(item.id)).content).toContain("Courtallam")
        expect(yield* library.findLink(`${server}/moved`)).toBeNull()

        const { item: note } = yield* library.saveNote(alice, { note: "Pack a towel" })
        expect((yield* Effect.flip(library.updateItem(alice, note.id, { url: "https://example.com" }))).message).toBe("Only links have an address and a cover.")
        expect((yield* Effect.flip(library.updateItem(alice, item.id, { coverUrl: "javascript:alert(1)" }))).message).toBe("A cover needs the web address of an image.")
      }))

    it.effect("says so when a page sends on to an address that's broken", () =>
      Effect.gen(function*() {
        const server = yield* fakeServer(Effect.succeed(HttpServerResponse.empty({ status: 302, headers: { location: "http://" } })))
        const fetcher = yield* SafeFetch
        expect((yield* Effect.flip(fetcher.get(server)))._tag).toBe("FetchFailed")
      }))

    it.effect("only ever asks for web addresses, also after a redirect", () =>
      Effect.gen(function*() {
        const server = yield* fakeServer(Effect.succeed(HttpServerResponse.redirect("ftp://files.example/kaveri", { status: 302 })))
        const { get, postJson } = yield* SafeFetch
        const refused = "Only web addresses can be fetched."
        expect((yield* Effect.flip(get("file:///etc/passwd"))).message).toBe(refused)
        expect((yield* Effect.flip(get(server))).message).toBe(refused)
        expect((yield* Effect.flip(postJson("ftp://files.example/", "{}", {}))).message).toBe(refused)
      }))
  })
})

describe("tidying markdown", () => {
  it.effect("keeps formulas, and signs like > as they were written", () =>
    Effect.gen(function*() {
      const math = (inner: string) => `<math xmlns="http://www.w3.org/1998/Math/MathML" data-latex="f<g">${inner}</math>`
      const page = yield* extractPage(
        `<!doctype html><html><head><title>Sums</title></head><body><article><h1>Sums</h1>
        <p>Half of it is ${math("<mfrac><mi>f</mi><mn>2</mn></mfrac><mo>&lt;</mo><mi>g</mi>")}, for every whole number n you can think of.</p>
        <p>A page of text is about 50kB when it isn't packed, and that is &gt; 100kB of code smaller than most pages today.</p></article></body></html>`,
        "https://example.com/sums"
      )
      expect(page.markdown).toContain(String.raw`$\frac{f}{2} < g$`)
      expect(page.markdown).toContain("that is > 100kB")
    }))

  it.effect("turns leftover HTML tables into markdown tables", () =>
    Effect.sync(() => {
      const out = tidyMarkdown("Intro\n\n<table><tbody><tr><th colspan=\"2\">Climate</th></tr><tr><th>Month</th><th>Rain | mm</th></tr><tr><td>Jan</td><td>20</td></tr></tbody></table>\n\nEnd <span>x</span>")
      expect(out).toBe("Intro\n\n| Climate |  |\n| --- | --- |\n| Month | Rain \\| mm |\n| Jan | 20 |\n\nEnd x")
    }))

  it.effect("tidies text full of tags that never close in one go", () =>
    Effect.sync(() => {
      const started = performance.now()
      for (const part of ["<table", "<div ", "<"]) tidyMarkdown(part.repeat(100_000))
      tidyMarkdown(`<table><tr>${"<td>a</td>".repeat(3000)}</tr>${"<tr><td>b</td></tr>".repeat(3000)}</table>`)
      expect(performance.now() - started).toBeLessThan(5000)
    }))
})

const videoId = "abc123XYZ_0"
const videoPage = `<!doctype html><html><head>
  <title>Building a waterfall garden - YouTube</title>
  <meta property="og:url" content="https://www.youtube.com/watch?v=${videoId}">
  <script type="application/ld+json">${JSON.stringify({
    "@type": "VideoObject",
    "@id": `https://www.youtube.com/watch?v=${videoId}`,
    name: "Building a waterfall garden",
    description: "A weekend project with river stones.",
    thumbnailUrl: ["https://i.ytimg.com/vi/abc/maxresdefault.jpg"]
  })}</script>
</head><body><div id="player"></div></body></html>`

const captions = `<?xml version="1.0" encoding="utf-8" ?><transcript>
  <text start="0.5" dur="2">Today we stack river stones.</text>
  <text start="3" dur="2">The pump hides under the basin &amp; stays quiet.</text>
</transcript>`

const fakeYoutube = () => {
  const calls: Array<string> = []
  const fetch = (async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input)
    calls.push(url.pathname)
    if (url.pathname === "/youtubei/v1/player") {
      return Response.json({
        videoDetails: { videoId },
        captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: `https://www.youtube.com/api/timedtext?v=${videoId}&lang=en`, languageCode: "en" }] } }
      })
    }
    if (url.pathname === "/api/timedtext") return new Response(captions, { headers: { "content-type": "text/xml" } })
    return new Response("", { status: 404 })
  }) as typeof globalThis.fetch
  return { calls, fetch }
}

describe("video transcripts", () => {
  it.effect("knows which links are single YouTube videos", () =>
    Effect.sync(() => {
      expect(isYoutubeVideo(`https://www.youtube.com/watch?v=${videoId}`)).toBe(true)
      expect(isYoutubeVideo(`https://m.youtube.com/watch?v=${videoId}&t=4`)).toBe(true)
      expect(isYoutubeVideo(`https://youtu.be/${videoId}`)).toBe(true)
      expect(isYoutubeVideo(`https://www.youtube.com/shorts/${videoId}`)).toBe(true)
      expect(isYoutubeVideo("https://www.youtube.com/@channel")).toBe(false)
      expect(isYoutubeVideo("https://youtu.be/")).toBe(false)
      expect(isYoutubeVideo(`https://example.com/watch?v=${videoId}`)).toBe(false)
    }))

  it.effect("saves a video's captions as its text", () =>
    Effect.gen(function*() {
      const youtube = fakeYoutube()
      const page = yield* extractPage(videoPage, `https://www.youtube.com/watch?v=${videoId}`, { videoFetch: youtube.fetch })
      expect(page.title).toBe("Building a waterfall garden")
      expect(page.markdown).toContain("river stones")
      expect(page.markdown).toContain("Transcript")
      expect(page.markdown).toContain("Today we stack river stones.")
      expect(page.markdown).toContain("The pump hides under the basin & stays quiet.")
      expect(youtube.calls).toContain("/api/timedtext")
    }))

  it.effect("keeps the description when captions can't be fetched", () =>
    Effect.gen(function*() {
      const failing = (() => Promise.reject(new TypeError("offline"))) as unknown as typeof globalThis.fetch
      const page = yield* extractPage(videoPage, `https://www.youtube.com/watch?v=${videoId}`, { videoFetch: failing })
      expect(page.title).toBe("Building a waterfall garden")
      expect(page.markdown).toContain("A weekend project with river stones.")
      expect(page.markdown).not.toContain("Transcript")
    }))

  it.effect("never fetches anything for other pages", () =>
    Effect.gen(function*() {
      const youtube = fakeYoutube()
      yield* extractPage(article, "https://example.com/falls", { videoFetch: youtube.fetch })
      expect(youtube.calls).toEqual([])
    }))

  layer(TestLibrary)((it) => {
    it.effect("only lets the transcript fetch reach YouTube", () =>
      Effect.gen(function*() {
        const { videoFetch } = yield* SafeFetch
        const refused = yield* Effect.promise(() => videoFetch("http://127.0.0.1/").then(() => false, () => true))
        const plainHttp = yield* Effect.promise(() => videoFetch("http://www.youtube.com/").then(() => false, () => true))
        const lookalike = yield* Effect.promise(() => videoFetch("https://youtube.com.example.org/").then(() => false, () => true))
        expect([refused, plainHttp, lookalike]).toEqual([true, true, true])
      }))
  })
})
