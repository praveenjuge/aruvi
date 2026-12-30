import { Defuddle } from "defuddle/node"
import { Effect, Schema } from "effect"
import { parseHTML } from "linkedom"
import { type ExtractedPage, tidyMarkdown } from "./Extract.ts"
import { applePodcasts } from "./sites/ApplePodcasts.ts"
import { arxivSite } from "./sites/Arxiv.ts"
import { bluesky } from "./sites/Bluesky.ts"
import { crates } from "./sites/Crates.ts"
import { devTo } from "./sites/DevTo.ts"
import { dockerHub } from "./sites/DockerHub.ts"
import { doi } from "./sites/Doi.ts"
import { github } from "./sites/GitHub.ts"
import { gitlab } from "./sites/GitLab.ts"
import { hackerNews } from "./sites/HackerNews.ts"
import { huggingFace } from "./sites/HuggingFace.ts"
import { lobsters } from "./sites/Lobsters.ts"
import { mastodon } from "./sites/Mastodon.ts"
import { npm } from "./sites/Npm.ts"
import { preprint } from "./sites/Preprint.ts"
import { pypi } from "./sites/Pypi.ts"
import { reddit } from "./sites/Reddit.ts"
import { type Get, type Site, SiteUnavailable, type Tools, unavailable } from "./sites/Site.ts"
import { stackExchange } from "./sites/StackExchange.ts"
import { vimeo } from "./sites/Vimeo.ts"
import { x } from "./sites/X.ts"

/**
 * Reads a page through the site's own public API, oEmbed or structured data
 * instead of its HTML, for sites people save often whose pages read poorly or
 * are blocked. Each has a file in `sites`; add a new one there and to the list
 * below. Everything they fetch goes through `SafeFetch`, and everything they
 * read is untrusted: it is turned into plain markdown the same way a page is.
 */

const contentId = "aruvi-site-content"

const markdownOptions = {
  markdown: true,
  contentSelector: `#${contentId}`,
  useAsync: false,
  removeExactSelectors: false,
  removePartialSelectors: false,
  removeContentPatterns: false,
  removeHiddenElements: false,
  removeLowScoring: false,
  removeSmallImages: false
} as const

export const htmlToMarkdown = (html: string, base: string, imageBase = base) =>
  Effect.tryPromise(async () => {
    const { document } = parseHTML(`<!doctype html><html><head><title></title></head><body><main id="${contentId}">${html}</main></body></html>`)
    const doc = document as unknown as Document
    for (const element of doc.querySelectorAll("script, style, noscript, template, iframe, object, embed, form, svg, button, input")) element.remove()
    // Markdown has no small print; keep what these wrap so links inside them stay links.
    for (const element of doc.querySelectorAll("sub, sup, small, u, font, center")) element.replaceWith(...element.childNodes)
    const absolute = (value: string | null, against: string) => {
      if (value === null || value.startsWith("#")) return value
      try {
        const url = new URL(value, against)
        return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null
      } catch {
        return null
      }
    }
    for (const anchor of doc.querySelectorAll("a[href]")) {
      const href = absolute(anchor.getAttribute("href"), base)
      if (href === null) anchor.removeAttribute("href")
      else anchor.setAttribute("href", href)
    }
    for (const image of doc.querySelectorAll("img")) {
      const src = absolute(image.getAttribute("data-canonical-src") ?? image.getAttribute("src"), imageBase)
      if (src === null) image.remove()
      else image.setAttribute("src", src)
    }
    // A neutral address, so none of Defuddle's own site extractors take over.
    const result = await Defuddle(doc, "https://aruvi.invalid/", markdownOptions)
    return tidyMarkdown(result.content ?? "")
  }).pipe(Effect.mapError(unavailable))

const sites: ReadonlyArray<Site> = [
  github, gitlab, arxivSite, preprint, doi, hackerNews, reddit, lobsters, stackExchange, devTo,
  x, bluesky, mastodon, vimeo, applePodcasts, npm, pypi, crates, huggingFace, dockerHub
]

const decoder = new TextDecoder()

export const extractSite = (input: string, get: Get): Effect.Effect<ExtractedPage, SiteUnavailable> | undefined => {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    return undefined
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined
  const text = (address: string, accept = "text/plain, */*;q=0.5") =>
    get(address, { accept, maxBytes: 5 * 1024 * 1024 }).pipe(Effect.map((page) => decoder.decode(page.body)), Effect.mapError(unavailable))
  const tools: Tools = {
    get,
    text,
    json: (schema, address, options) =>
      get(address, { accept: options?.accept ?? "application/json", maxBytes: options?.maxBytes ?? 10 * 1024 * 1024 }).pipe(
        Effect.flatMap((page) => Schema.decodeEffect(Schema.fromJsonString(schema))(decoder.decode(page.body))),
        Effect.mapError(unavailable)
      )
  }
  for (const site of sites) {
    const found = site(url, tools)
    if (found === undefined) continue
    return found.pipe(Effect.flatMap((page) =>
      htmlToMarkdown(page.html, page.base ?? url.href, page.imageBase ?? page.base ?? url.href).pipe(Effect.map((markdown): ExtractedPage => ({
        title: page.title.replace(/\s+/g, " ").trim().slice(0, 500),
        markdown,
        wordCount: markdown.split(/\s+/).filter(Boolean).length,
        imageUrl: page.imageUrl?.startsWith("https://") ? page.imageUrl : null,
        faviconUrl: page.faviconUrl === undefined ? `${url.origin}/favicon.ico` : page.faviconUrl,
        siteName: page.siteName.slice(0, 200)
      })))
    ))
  }
  return undefined
}
