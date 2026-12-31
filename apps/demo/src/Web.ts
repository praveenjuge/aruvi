import { decodeEscapes } from "@aruvi/api/urls"
import { creditOf, pageAt, type PageName, pictureFile } from "../sample/pages.ts"
import { feedAt } from "../sample/feed.ts"
import { writePage } from "./readers/Extract.ts"

const unread = "In your own Aruvi, its text goes here."

/** The web as the demo's library sees it: the pages it knows, and for any other only their address. */
export const makeWeb = (readText: (name: PageName) => Promise<string>) => async (url: URL): Promise<Response> => {
  const feed = feedAt(url.href)
  if (feed !== undefined) return new Response(feed, { headers: { "content-type": "application/rss+xml" } })
  const known = pageAt(url.href)
  if (known === undefined) {
    const title = `${url.hostname.replace(/^www\./, "")}${decodeEscapes(url.pathname).replace(/\/$/, "")}`
    return writePage({ title, markdown: unread, wordCount: 0, imageUrl: null, faviconUrl: null, siteName: null })
  }
  const [name, page] = known
  const text = await readText(name)
  return writePage({
    title: page.title,
    markdown: `${text.trim()}\n\n---\n\n${creditOf(page)}`,
    wordCount: text.split(/\s+/).length,
    imageUrl: page.picture === undefined ? null : pictureFile(name),
    faviconUrl: null,
    siteName: page.site
  })
}
