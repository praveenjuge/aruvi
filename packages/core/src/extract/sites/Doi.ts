import { decodeEscapes, siteKey } from "@aruvi/api/urls"
import { Effect, Schema } from "effect"
import { arxiv, arxivId } from "./Arxiv.ts"
import { esc, facts, link, opt, plain, type Site } from "./Site.ts"

const CrossrefWork = Schema.Struct({
  message: Schema.Struct({
    title: opt(Schema.Array(Schema.String)),
    author: opt(Schema.Array(Schema.Struct({ given: opt(Schema.String), family: opt(Schema.String), name: opt(Schema.String) }))),
    "container-title": opt(Schema.Array(Schema.String)),
    publisher: opt(Schema.String),
    published: opt(Schema.Struct({ "date-parts": opt(Schema.Array(Schema.Array(Schema.NullOr(Schema.Finite)))) })),
    abstract: opt(Schema.String),
    URL: opt(Schema.String)
  })
})

export const doi: Site = (url, t) => {
  if (!/^(dx\.)?doi\.org$/i.test(siteKey(url.hostname))) return undefined
  const id = decodeEscapes(url.pathname.slice(1))
  if (!/^10\.\d{4,9}\/\S+$/.test(id)) return undefined
  const arxivDoi = /^10\.48550\/arxiv\.(.+)$/i.exec(id)?.[1]
  if (arxivDoi !== undefined && arxivId.test(arxivDoi)) return arxiv(t, arxivDoi)
  return t.json(CrossrefWork, `https://api.crossref.org/works/${encodeURIComponent(id)}`).pipe(Effect.map(({ message: work }) => {
    const authors = (work.author ?? []).map((author) => author.name ?? [author.given, author.family].filter(Boolean).join(" "))
    const parts = work["published"]?.["date-parts"]?.[0]?.filter((n): n is number => n !== null) ?? []
    const journal = work["container-title"]?.[0]
    return {
      title: plain(work.title?.[0] ?? id),
      siteName: journal ?? work.publisher ?? "DOI",
      faviconUrl: null,
      html: [
        authors.length > 0 ? `<p>${authors.map(esc).join(", ")}</p>` : "",
        facts(journal && esc(journal), parts.length > 0 && parts.map((n) => String(n).padStart(2, "0")).join("-"), link(work.URL ?? url.href, `doi:${id}`)),
        // Crossref abstracts are JATS XML; without the namespace they read as HTML.
        work.abstract ? `<h2>Abstract</h2>${work.abstract.replace(/<(\/?)jats:/g, "<$1").replace(/<(\/?)title>/g, "<$1h3>")}` : ""
      ].join(""),
      base: url.href
    }
  }))
}
