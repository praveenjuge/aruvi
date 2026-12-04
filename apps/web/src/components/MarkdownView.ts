import type { Html } from "effect/ui/html"
import { Markdown, MarkdownParser } from "effect/ui/html"

const cache = new Map<string, Markdown.Document>()

/** Parses leniently, so saved pages with odd syntax still render. Keeps the last few. */
const parse = (source: string) => {
  const cached = cache.get(source)
  if (cached !== undefined) return cached
  const { document } = MarkdownParser.parseMarkdownLenient(source)
  cache.set(source, document)
  if (cache.size > 24) cache.delete(cache.keys().next().value!)
  return document
}

/**
 * Renders markdown from notes and saved pages. Links open in a new tab
 * without passing on where they came from, and images load lazily from
 * their original site.
 */
export const markdownView = <M>(h: Html.H<M>, source: string) =>
  Markdown.view(h, parse(source), {
    views: {
      Link: (h, link, content) =>
        h.a.attrs({ href: link.url, target: "_blank", rel: "noopener noreferrer nofollow" }).children(content),
      Image: (h, image) =>
        h.img.attrs({ src: image.url, alt: image.alt, loading: "lazy", referrerpolicy: "no-referrer", decoding: "async" })
    }
  }).class("prose")
