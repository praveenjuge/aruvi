import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { FetchFailed } from "../src/extract/SafeFetch.ts"
import { extractSite } from "../src/extract/Sites.ts"

/** A one-page PDF that says "Hogenakkal coracles", standing in for a paper. */
const pdf = new TextEncoder().encode(`%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 52>>stream
BT /F1 18 Tf 20 50 Td (Hogenakkal coracles) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF`)

interface Recorded {
  readonly status: number
  readonly contentType: string
  readonly body: string
}

/**
 * Answers the way the sites did when the fixture was recorded, from
 * `test/fixtures/sites`, and records what was asked. Anything else is a 404.
 */
const fakeGet = (responses: Record<string, Recorded>) => {
  const asked: Array<string> = []
  const get = (url: string) => {
    asked.push(url)
    const found = responses[url]
    if (found === undefined || found.status >= 400) {
      return Effect.fail(new FetchFailed({ message: `${found?.status ?? 404}`, retryable: false }))
    }
    const body = found.body === "(pdf)" ? pdf : new TextEncoder().encode(found.body)
    return Effect.succeed({ url, status: found.status, contentType: found.contentType, body })
  }
  return { asked, get }
}

interface Fixture {
  readonly url: string
  readonly responses: Record<string, Recorded>
}

/** Imported rather than read from disk, since Cloudflare's runtime has none. */
const fixture = (name: string) =>
  Effect.promise(() => import(`./fixtures/sites/${name}.json`).then((module: { readonly default: Fixture }) => module.default))

const read = Effect.fnUntraced(function*(name: string) {
  const { url, responses } = yield* fixture(name)
  const run = extractSite(url, fakeGet(responses).get)
  if (run === undefined) throw new Error(`No site claimed ${url}`)
  return yield* run
})

describe("site extractors", () => {
  it.effect("reads a GitHub repository's facts and README, with links to the repository", () =>
    Effect.gen(function*() {
      const page = yield* read("github-repo")
      expect(page.title).toBe("praveenjuge/aruvi: Self-hosted bookmarks you share with your AI agents. One binary, one SQLite file, MCP and REST built in.")
      expect(page.siteName).toBe("GitHub")
      expect(page.markdown).toContain("self-hosted bookmarking app")
      // Relative README images resolve to the raw file, not the HTML page.
      expect(page.markdown).toContain("https://raw.githubusercontent.com/praveenjuge/aruvi/main/apps/docs/public/screenshots/")
      expect(page.faviconUrl).toBe("https://github.com/favicon.ico")
    }))

  it.effect("reads a GitHub issue with its comments", () =>
    Effect.gen(function*() {
      const page = yield* read("github-issue")
      expect(page.title).toBe("Fix ?? operator · Issue #1 · oven-sh/bun")
      expect(page.markdown).toContain("closed · opened by **Jarred-Sumner** · 2021-08-12")
      expect(page.markdown).toContain('var hello = foo ?? "world";')
      expect(page.markdown).toMatch(/## Comments\n\n> \*\*tnfAngel\*\* · \[2024-02-18\]/)
    }))

  it.effect("reads an arXiv paper's abstract and its PDF's text", () =>
    Effect.gen(function*() {
      const { url, responses } = yield* fixture("arxiv")
      const { asked, get } = fakeGet(responses)
      const page = yield* extractSite(url, get)!
      expect(page.title).toBe("Attention Is All You Need")
      expect(page.siteName).toBe("arXiv")
      expect(page.markdown).toContain("Ashish Vaswani, Noam Shazeer")
      expect(page.markdown).toContain("## Abstract\n\nThe dominant sequence transduction models")
      expect(page.markdown).toContain("## Full text\n\nHogenakkal coracles")
      expect(asked).toContain("https://arxiv.org/pdf/1706.03762")
    }))

  it.effect("keeps an arXiv paper's abstract when its PDF can't be read", () =>
    Effect.gen(function*() {
      const { url, responses } = yield* fixture("arxiv")
      const withoutPdf = Object.fromEntries(Object.entries(responses).filter(([, r]) => r.body !== "(pdf)"))
      const page = yield* extractSite(url, fakeGet(withoutPdf).get)!
      expect(page.markdown).toContain("The dominant sequence transduction models")
      expect(page.markdown).not.toContain("Full text")
    }))

  it.effect("reads a Hacker News story with its comment tree", () =>
    Effect.gen(function*() {
      const page = yield* read("hackernews")
      expect(page.title).toBe("Y Combinator")
      expect(page.siteName).toBe("Hacker News")
      // sama's comment, pg's reply inside it, and dmon's reply inside that.
      expect(page.markdown).toMatch(/> \*\*sama\*\*[\s\S]*> > \*\*pg\*\*[\s\S]*> > > \*\*dmon\*\*/)
    }))

  it.effect("reads a Reddit thread from its JSON with the top comments", () =>
    Effect.gen(function*() {
      const comment = (author: string, body: string, replies: ReadonlyArray<unknown> = []) => ({
        kind: "t1",
        data: {
          author,
          body_html: `&lt;div class="md"&gt;&lt;p&gt;${body}&lt;/p&gt;&lt;/div&gt;`,
          score: 12,
          created_utc: 1717200000,
          permalink: `/r/rust/comments/abc/x/${author}/`,
          replies: replies.length === 0 ? "" : { kind: "Listing", data: { children: replies } }
        }
      })
      const listing = [
        { kind: "Listing", data: { children: [{ kind: "t3", data: { title: "Borrow checker tips", author: "ferris", subreddit_name_prefixed: "r/rust", is_self: true, selftext_html: "&lt;p&gt;What helped you?&lt;/p&gt;", score: 340, created_utc: 1717200000 } }] } },
        { kind: "Listing", data: { children: [comment("alice", "Clone first, optimise later.", [comment("bob", "Agreed &amp;amp; then profile.")]), { kind: "more", data: {} }] } }
      ]
      const { get } = fakeGet({
        "https://www.reddit.com/r/rust/comments/abc/borrow_checker_tips.json?raw_json=1&limit=60&depth=4&sort=top": { status: 200, contentType: "application/json", body: JSON.stringify(listing) }
      })
      const page = yield* extractSite("https://old.reddit.com/r/rust/comments/abc/borrow_checker_tips/?utm_source=share", get)!
      expect(page.title).toBe("Borrow checker tips")
      expect(page.markdown).toContain("r/rust · by **ferris** · 340 points · 2024-06-01")
      expect(page.markdown).toContain("What helped you?")
      expect(page.markdown).toMatch(/> \*\*alice\*\* · \[2024-06-01\]\(https:\/\/www\.reddit\.com\/r\/rust\/comments\/abc\/x\/alice\/\) · 12 points\n>\s*\n> Clone first, optimise later\./)
      expect(page.markdown).toContain("> > Agreed & then profile.")
    }))

  it.effect("names a Reddit post from oEmbed when Reddit refuses its JSON", () =>
    Effect.gen(function*() {
      const page = yield* read("reddit")
      expect(page.title).toBe("26F looking for friends")
      expect(page.markdown).toContain("by **peachppom**")
    }))

  it.effect("reads a Lobsters story with comments nested by depth", () =>
    Effect.gen(function*() {
      const page = yield* read("lobsters")
      expect(page.title).toBe("Sans AI reads fine to AI. It doesn't read at all to me")
      expect(page.markdown).toContain("[xogium.me](https://xogium.me/sans-ai-reads-fine-to-ai) · a11y · 31 points · by **ettolrach**")
      expect(page.markdown).toMatch(/^> \*\*ThinkChaos\*\*/m)
      expect(page.markdown).toMatch(/^> > \*\*/m)
    }))

  it.effect("reads a Stack Overflow question with its top answers", () =>
    Effect.gen(function*() {
      const page = yield* read("stackoverflow")
      expect(page.title).toBe("Why is conditional processing of a sorted array faster than of an unsorted array?")
      expect(page.siteName).toBe("Stack Overflow")
      expect(page.markdown).toContain("```cpp")
      expect(page.markdown).toMatch(/### Accepted answer · [\d,]+ votes · Mysticial/)
      expect(page.markdown).toContain("branch prediction")
      // A caption in small print keeps its links as links, not as raw tags.
      expect(page.markdown).toContain("by Mecanismo, via Wikimedia Commons")
      expect(page.markdown).not.toContain("<a href")
    }))

  it.effect("reads an X post through oEmbed", () =>
    Effect.gen(function*() {
      const page = yield* read("x")
      expect(page.title).toBe("Andrej Karpathy on X: The hottest new programming language is English")
      expect(page.markdown).toContain("**Andrej Karpathy** (@karpathy) · [January 24, 2023](https://x.com/karpathy/status/1617979122625712128)")
    }))

  it.effect("reads a Bluesky post with its most liked replies first", () =>
    Effect.gen(function*() {
      const page = yield* read("bluesky")
      expect(page.title).toMatch(/^Bluesky: 👋 Bluesky is an open social network/)
      expect(page.markdown).toContain("## Replies")
      const likes = [...page.markdown.matchAll(/^> \*\*([^*]+)\*\*/gm)].length
      expect(likes).toBeGreaterThan(0)
    }))

  it.effect("reads a Mastodon post and its replies", () =>
    Effect.gen(function*() {
      const page = yield* read("mastodon")
      expect(page.title).toMatch(/^Eugen Rochko: Still can’t decide if a dedicated blu-ray player/)
      expect(page.siteName).toBe("mastodon.social")
      expect(page.markdown).toContain("## Replies")
    }))

  it.effect("reads a Vimeo video, an Apple Podcasts episode, a Hugging Face model and a DOI", () =>
    Effect.gen(function*() {
      const video = yield* read("vimeo")
      expect(video.title).toBe("The New Vimeo Player (You Know, For Videos)")
      expect(video.markdown).toContain("Lightning fast playback")
      const episode = yield* read("apple-podcasts")
      expect(episode.title).toBe("El Niño Is Here, and It’s Brutal")
      expect(episode.markdown).toContain("[The Daily](https://podcasts.apple.com/podcast/id1200361736) · 2026-12-07 · 29 min")
      const model = yield* read("huggingface")
      expect(model.title).toBe("openai-community/gpt2")
      expect(model.markdown).toContain("text-generation · transformers")
      // The model card's YAML front matter is not part of its text.
      expect(model.markdown).not.toContain("license: mit")
      const paper = yield* read("doi")
      expect(paper.title).toBe("Deep learning")
      expect(paper.siteName).toBe("Nature")
      expect(paper.markdown).toContain("Yann LeCun, Yoshua Bengio, Geoffrey Hinton")
    }))

  it.effect("leaves other links, and site pages it doesn't read, to the page fetcher", () =>
    Effect.sync(() => {
      const { asked, get } = fakeGet({})
      for (
        const url of [
          "https://example.com/post",
          "https://github.com/features/actions",
          "https://github.com/oven-sh/bun/tree/main/src",
          "https://news.ycombinator.com/news",
          "https://www.reddit.com/r/rust/",
          "https://notgithub.com/a/b",
          "https://en.wikipedia.org/wiki/Kaveri"
        ]
      ) expect(extractSite(url, get)).toBeUndefined()
      expect(asked).toEqual([])
    }))

  it("takes links with broken escapes", () => {
    for (const url of ["https://github.com/oven-sh/%E0%A4%A", "https://doi.org/10.1000/%zz", "https://www.npmjs.com/package/%zz"]) {
      expect(() => extractSite(url, fakeGet({}).get)).not.toThrow()
    }
  })

  it.effect("fails when the site's API can't be read, so the page is fetched instead", () =>
    Effect.gen(function*() {
      const missing = yield* Effect.flip(extractSite("https://github.com/oven-sh/bun/issues/1", fakeGet({}).get)!)
      expect(missing.retryable).toBe(false)
      // A busy API is worth trying again, even when the page itself refuses Aruvi.
      const busy = () => Effect.fail(new FetchFailed({ message: "The site took too long to answer.", retryable: true }))
      const timedOut = yield* Effect.flip(extractSite("https://www.biorxiv.org/content/10.1101/2021.10.04.463034v1", busy)!)
      expect(timedOut.retryable).toBe(true)
    }))

  it.effect("drops scripts and script links from what a site's API returns", () =>
    Effect.gen(function*() {
      const issue = {
        number: 7,
        title: "Hostile",
        state: "open",
        html_url: "https://github.com/a/b/issues/7",
        body_html: `<p>Hello <a href="javascript:alert(1)">click</a> <a href="/a/b/pull/8">#8</a></p><script>alert(2)</script><img src="x" onerror="alert(3)"><iframe src="https://evil.example"></iframe>`
      }
      const { get } = fakeGet({
        "https://api.github.com/repos/a/b/issues/7": { status: 200, contentType: "application/json", body: JSON.stringify(issue) },
        "https://api.github.com/repos/a/b/issues/7/comments?per_page=30": { status: 200, contentType: "application/json", body: "[]" }
      })
      const page = yield* extractSite("https://github.com/a/b/issues/7", get)!
      expect(page.markdown).toContain("Hello click [#8](https://github.com/a/b/pull/8)")
      expect(page.markdown).not.toMatch(/javascript:|alert|evil\.example|onerror/)
    }))
})
