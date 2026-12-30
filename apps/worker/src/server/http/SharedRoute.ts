import { Address } from "@aruvi/core/Address"
import { type SharedLink, type SharedView, Shares } from "@aruvi/core/shares/Shares"
import { Effect, Layer } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"

/** Text for HTML and XML, with nothing in it read as markup. */
const escape = (text: string) =>
  text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]!)

const day = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" })

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return url
  }
}

/**
 * Shared pages hold other sites' titles and the person's notes, so nothing
 * in them may run, load from elsewhere, or tell those sites where they were.
 */
const pageHeaders = {
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
  "cache-control": "no-cache"
}

/** The web app's colour tokens, copied, since this page doesn't load the app's styles. */
const style = `
:root {
  color-scheme: light dark;
  --bg: light-dark(#ffffff, #0a0a0a); --border: light-dark(#e8e8e8, #232323); --text: light-dark(#0a0a0a, #ededed);
  --muted: light-dark(#525252, #a3a3a3); --accent: light-dark(#2b7a3b, #5fbf72);
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 15px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 680px; margin: 0 auto; padding: 48px 24px 64px; }
h1 { font-size: 22px; font-weight: 600; letter-spacing: -0.01em; line-height: 1.3; margin: 0 0 6px; overflow-wrap: anywhere; }
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
h1 a { color: var(--text); }
.muted { color: var(--muted); font-size: 13px; }
.from { margin: 0 0 24px; }
.note { white-space: pre-wrap; overflow-wrap: anywhere; margin: 20px 0; }
ul { list-style: none; margin: 24px 0 0; padding: 0; border: 1px solid var(--border); border-radius: 10px; }
li { padding: 10px 14px; border-top: 1px solid var(--border); overflow-wrap: anywhere; }
li:first-child { border-top: 0; }
li a { color: var(--text); font-weight: 500; }
blockquote { margin: 16px 0 0; padding: 2px 0 2px 14px; border-left: 2px solid var(--accent); }
blockquote p { margin: 4px 0 0; }
footer { margin-top: 32px; }
`

const page = (title: string, body: string, feedUrl?: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escape(title)}</title>
${feedUrl === undefined ? "" : `<link rel="alternate" type="application/rss+xml" title="${escape(title)}" href="${escape(feedUrl)}">`}
<style>${style}</style>
</head>
<body><main>
<p class="from muted">Shared from Aruvi</p>
${body}
</main></body>
</html>`

const outbound = (url: string, text: string) => `<a href="${escape(url)}" rel="noopener noreferrer nofollow ugc">${escape(text)}</a>`

const itemBody = (view: Extract<SharedView, { _tag: "Item" }>) => [
  `<h1>${view.url === null ? escape(view.title) : outbound(view.url, view.title)}</h1>`,
  `<p class="muted">${[view.url === null ? null : escape(view.siteName ?? hostOf(view.url)), `Saved ${day.format(view.savedAt)}`].filter((part) => part !== null).join(" · ")}</p>`,
  view.note.trim() === "" ? "" : `<div class="note">${escape(view.note.trim())}</div>`,
  ...view.highlights.map((highlight) =>
    `<blockquote><p>${escape(highlight.quote)}</p>${highlight.note.trim() === "" ? "" : `<p class="muted">${escape(highlight.note.trim())}</p>`}</blockquote>`
  )
].join("\n")

const linkRow = (link: SharedLink) =>
  `<li>${link.url === null ? escape(link.title) : outbound(link.url, link.title)}<br><span class="muted">${
    [link.url === null ? null : escape(link.siteName ?? hostOf(link.url)), day.format(link.savedAt)].filter((part) => part !== null).join(" · ")
  }</span></li>`

const listBody = (view: Extract<SharedView, { _tag: "List" }>, feedUrl: string) => [
  `<h1>${view.kind === "tag" ? "#" : ""}${escape(view.title)}</h1>`,
  `<p class="muted">${view.items.length === 1 ? "1 link" : `${view.items.length} links`}</p>`,
  view.items.length === 0 ? `<p class="muted">Nothing here yet.</p>` : `<ul>${view.items.map(linkRow).join("")}</ul>`,
  `<footer class="muted"><a href="${escape(feedUrl)}">Follow with RSS</a></footer>`
].join("\n")

const rss = (view: Extract<SharedView, { _tag: "List" }>, pageUrl: string, feedUrl: string) => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>${escape(view.kind === "tag" ? `#${view.title}` : view.title)}</title>
<link>${escape(pageUrl)}</link>
<atom:link href="${escape(feedUrl)}" rel="self" type="application/rss+xml"/>
<description>Links shared from Aruvi</description>
<lastBuildDate>${new Date(view.updatedAt).toUTCString()}</lastBuildDate>
${view.items.filter((link) => link.url !== null).map((link) => `<item><title>${escape(link.title)}</title><link>${escape(link.url!)}</link><guid isPermaLink="true">${escape(link.url!)}</guid><pubDate>${new Date(link.savedAt).toUTCString()}</pubDate></item>`).join("\n")}
</channel></rss>`

export const notFoundPage = HttpServerResponse.text(
  page("Link not found", `<h1>This link doesn't work anymore</h1><p class="muted">It may have been turned off, or it ran out.</p>`),
  { status: 404, contentType: "text/html; charset=utf-8", headers: pageHeaders }
)

/**
 * Shared links: `/s/:token` shows one item, a folder or a tag to anyone who
 * has the link, and `/s/:token/feed.xml` is a folder's or tag's RSS feed.
 */
export const SharedRoute = Layer.unwrap(Effect.gen(function*() {
  const address = yield* Address
  return Layer.mergeAll(
    HttpRouter.add(
      "GET",
      "/s/:token",
      Effect.gen(function*() {
        const shares = yield* Shares
        const { token } = yield* HttpRouter.params
        const view = yield* shares.view(token ?? "").pipe(Effect.option)
        if (view._tag === "None") return notFoundPage
        const feedUrl = `${address.publicUrl}/s/${token}/feed.xml`
        const html = view.value._tag === "Item"
          ? page(view.value.title, itemBody(view.value))
          : page(view.value.title, listBody(view.value, feedUrl), feedUrl)
        return HttpServerResponse.text(html, { contentType: "text/html; charset=utf-8", headers: pageHeaders })
      })
    ),
    HttpRouter.add(
      "GET",
      "/s/:token/feed.xml",
      Effect.gen(function*() {
        const shares = yield* Shares
        const { token } = yield* HttpRouter.params
        const view = yield* shares.view(token ?? "").pipe(Effect.option)
        if (view._tag === "None" || view.value._tag !== "List") {
          return HttpServerResponse.text("This feed doesn't work anymore.", { status: 404, headers: { "x-robots-tag": "noindex" } })
        }
        const pageUrl = `${address.publicUrl}/s/${token}`
        return HttpServerResponse.text(rss(view.value, pageUrl, `${pageUrl}/feed.xml`), {
          contentType: "application/rss+xml; charset=utf-8",
          headers: { "x-robots-tag": "noindex", "cache-control": "no-cache", "content-security-policy": "default-src 'none'" }
        })
      })
    )
  )
}))
