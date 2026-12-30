import type { Html } from "effect/ui/html"
import { Markdown, MarkdownParser } from "effect/ui/html"

const cache = new Map<string, Markdown.Document>()

const parse = (source: string) => {
  const cached = cache.get(source)
  if (cached !== undefined) return cached
  const { document } = MarkdownParser.parseMarkdownLenient(source)
  cache.set(source, document)
  if (cache.size > 24) cache.delete(cache.keys().next().value!)
  return document
}

export const markdownView = <M>(h: Html.H<M>, source: string) =>
  Markdown.view(h, parse(source), {
    views: {
      Heading: (h, { level }, content) => (h[`h${Math.min(level + 1, 6) as 2 | 3 | 4 | 5 | 6}`] as typeof h.h2).children(content),
      Link: (h, link, content) =>
        link.url.startsWith("/") && !link.url.startsWith("//")
          ? h.a.attrs({ href: link.url }).children(content)
          : h.a.attrs({ href: link.url, target: "_blank", rel: "noopener noreferrer nofollow" }).children(content),
      Image: (h, image) =>
        h.img.attrs({ src: image.url, alt: image.alt, loading: "lazy", referrerpolicy: "no-referrer", decoding: "async" })
    }
  }).class("prose")

export const withItemLinks = (
  note: string,
  links: ReadonlyArray<{ readonly label: string; readonly item: { readonly id: string } | null }>,
  hrefs: { readonly item: (id: string) => string; readonly search: (q: string) => string }
) =>
  note.replace(/\[\[([^[\]\n|]{1,200})(?:\|([^[\]\n]{0,200}))?\]\]/g, (_, target: string, shown: string | undefined) => {
    const title = target.trim()
    const found = links.find((link) => link.label.toLowerCase() === title.toLowerCase())?.item
    const text = (shown ?? "").trim() || title
    const href = found === undefined || found === null ? hrefs.search(`"${title}"`) : hrefs.item(found.id)
    return `[${text.replace(/[[\]]/g, "")}](<${href}>)`
  })
