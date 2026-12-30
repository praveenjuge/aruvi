import { Effect } from "effect"
import { parseHTML } from "linkedom"
import { esc, facts, link, Oembed, postTitle, type Site, unavailable } from "./Site.ts"

export const x: Site = (url, t) => {
  if (!/^(www\.|mobile\.)?(x|twitter)\.com$/i.test(url.hostname)) return undefined
  const match = /^\/(\w{1,15})\/status(?:es)?\/(\d+)/.exec(url.pathname)
  if (match === null) return undefined
  const post = `https://twitter.com/${match[1]}/status/${match[2]}`
  return t.json(Oembed, `https://publish.twitter.com/oembed?url=${encodeURIComponent(post)}&omit_script=1&dnt=true`).pipe(Effect.flatMap((embed) => {
    const { document } = parseHTML(`<!doctype html><html><body>${embed.html ?? ""}</body></html>`)
    const text = (document as unknown as Document).querySelector("blockquote > p")
    if (text === null) return Effect.fail(unavailable())
    for (const anchor of text.querySelectorAll("a[href]")) {
      if (/^https?:\/\/t\.co\//.test(anchor.getAttribute("href") ?? "") && /^(https?:\/\/|[\w-]+\.[\w.]+\/)/.test(anchor.textContent ?? "")) {
        const shown = anchor.textContent!.trim()
        anchor.setAttribute("href", /^https?:/.test(shown) ? shown : `https://${shown}`)
      }
    }
    const author = embed.author_name ?? match[1]!
    const date = (document as unknown as Document).querySelector("blockquote > a")?.textContent?.trim()
    return Effect.succeed({
      title: postTitle(`${author} on X`, text.textContent ?? ""),
      siteName: "X",
      html: `<p>${text.innerHTML}</p>${facts(`<strong>${esc(author)}</strong> (@${esc(match[1]!)})`, date && link(url.href, date))}`,
      base: url.href
    })
  }))
}
