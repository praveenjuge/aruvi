import { siteKey } from "@aruvi/api/urls"
import { Effect, Option } from "effect"
import { DOMParser } from "linkedom"
import { extractPdf } from "../Pdf.ts"
import { day, esc, facts, link, paragraphs, type Site, type Tools, unavailable } from "./Site.ts"

export const arxivId = /^((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(?:v\d+)?)$/i

const pdfMaxBytes = 30 * 1024 * 1024

export const arxiv = (t: Tools, id: string) =>
  Effect.gen(function*() {
    const xml = yield* t.text(`https://export.arxiv.org/api/query?id_list=${encodeURIComponent(id)}`, "application/atom+xml")
    const feed = new DOMParser().parseFromString(xml, "text/xml") as unknown as Document
    const entry = feed.getElementsByTagName("entry")[0]
    const field = (name: string) => (entry?.getElementsByTagName(name)[0]?.textContent ?? "").replace(/\s+/g, " ").trim()
    if (entry === undefined || !field("id").includes("arxiv.org/abs/")) return yield* unavailable()
    const authors = [...entry.getElementsByTagName("author")].map((author) => author.getElementsByTagName("name")[0]?.textContent?.trim() ?? "")
    const categories = [...entry.getElementsByTagName("category")].map((category) => category.getAttribute("term") ?? "").filter(Boolean)
    const pdfUrl = `https://arxiv.org/pdf/${id}`
    const pdf = yield* t.get(pdfUrl, { accept: "application/pdf", maxBytes: pdfMaxBytes }).pipe(
      Effect.flatMap((page) => extractPdf(page.body)),
      Effect.option
    )
    return {
      title: field("title"),
      siteName: "arXiv",
      html: [
        authors.length > 0 ? `<p>${authors.map(esc).join(", ")}</p>` : "",
        facts(day(field("published")), categories.slice(0, 5).map(esc).join(", "), field("arxiv:comment") && esc(field("arxiv:comment")), link(pdfUrl, "PDF")),
        `<h2>Abstract</h2>${paragraphs(field("summary"))}`,
        Option.match(pdf, { onNone: () => "", onSome: (read) => read.text === "" ? "" : `<h2>Full text</h2>${paragraphs(read.text)}` })
      ].join(""),
      base: `https://arxiv.org/abs/${id}`
    }
  })

export const arxivSite: Site = (url, t) => {
  if (siteKey(url.hostname) === "arxiv.org" || url.hostname === "export.arxiv.org") {
    const id = /^\/(?:abs|html)\/(.+?)\/?$/.exec(url.pathname)?.[1]
    return id !== undefined && arxivId.test(id) ? arxiv(t, id) : undefined
  }
  if (siteKey(url.hostname) === "huggingface.co") {
    const id = /^\/papers\/([\d.]+(?:v\d+)?)\/?$/.exec(url.pathname)?.[1]
    return id !== undefined && arxivId.test(id) ? arxiv(t, id) : undefined
  }
  return undefined
}
