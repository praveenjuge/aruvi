import { Effect, Schema } from "effect"
import { day, esc, facts, link, opt, paragraphs, type Site, unavailable } from "./Site.ts"

const PreprintDetails = Schema.Struct({
  collection: Schema.Array(Schema.Struct({
    title: Schema.String,
    authors: opt(Schema.String),
    date: opt(Schema.String),
    version: opt(Schema.String),
    abstract: opt(Schema.String),
    category: opt(Schema.String),
    server: opt(Schema.String)
  }))
})

export const preprint: Site = (url, t) => {
  const server = /^(?:www\.)?(biorxiv|medrxiv)\.org$/i.exec(url.hostname)?.[1]?.toLowerCase()
  const doi = /^\/content\/(10\.1101\/(?:\d{4}\.\d{2}\.\d{2}\.)?\d+)/.exec(url.pathname)?.[1]
  if (server === undefined || doi === undefined) return undefined
  return t.json(PreprintDetails, `https://api.biorxiv.org/details/${server}/${doi}`).pipe(Effect.flatMap((details) => {
    const paper = details.collection.at(-1)
    if (paper === undefined) return Effect.fail(unavailable())
    return Effect.succeed({
      title: paper.title,
      siteName: server === "biorxiv" ? "bioRxiv" : "medRxiv",
      faviconUrl: server === "biorxiv" ? null : undefined,
      html: [
        paper.authors ? `<p>${esc(paper.authors.replace(/;\s*/g, ", "))}</p>` : "",
        facts(day(paper.date), paper.version && `version ${esc(paper.version)}`, paper.category && esc(paper.category), link(`https://doi.org/${doi}`, `doi:${doi}`)),
        `<h2>Abstract</h2>${paragraphs(paper.abstract ?? "")}`
      ].join(""),
      base: url.href
    })
  }))
}
