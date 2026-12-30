import { Defuddle } from "defuddle/node"
import { DateTime, Effect, Option, Schema } from "effect"
import { siteKey } from "@aruvi/api/urls"
import { DOMParser, parseHTML } from "linkedom"
import { marked } from "marked"
import { type ExtractedPage, tidyMarkdown } from "./Extract.ts"
import type { PdfFailed, PdfText } from "./Pdf.ts"
import { FetchFailed, type SafeFetch } from "./SafeFetch.ts"

/**
 * Site extractors read a page through the site's own public API, oEmbed or
 * structured data instead of its HTML, for sites people save often whose
 * pages read poorly or are blocked. Everything they fetch goes through
 * `SafeFetch`, and everything they read is untrusted: it is turned into
 * plain markdown the same way a page is.
 */

type Get = SafeFetch["Service"]["get"]
type ReadPdf = (bytes: Uint8Array) => Effect.Effect<PdfText, PdfFailed>

/** A site's API couldn't be read, so its page is fetched instead. */
export class SiteUnavailable extends Schema.TaggedError<SiteUnavailable>()("SiteUnavailable", {
  /** True when the API timed out or was busy, so trying again later might work. */
  retryable: Schema.Boolean
}) {}
const unavailable = (cause?: unknown) => new SiteUnavailable({ retryable: cause instanceof FetchFailed && cause.retryable })

/** What a site extractor found, before it becomes markdown. */
interface Found {
  readonly title: string
  readonly siteName: string
  readonly imageUrl?: string | null | undefined
  /** The site's icon when it isn't at `/favicon.ico`, or `null` when it has none Aruvi can load. */
  readonly faviconUrl?: string | null | undefined
  /** The content as HTML. Relative links resolve against `base`, images against `imageBase`. */
  readonly html: string
  readonly base?: string | undefined
  readonly imageBase?: string | undefined
}

interface Tools {
  readonly get: Get
  readonly readPdf: ReadPdf
  readonly text: (url: string, accept?: string) => Effect.Effect<string, SiteUnavailable>
  readonly json: <S extends Schema.ConstraintDecoder<unknown>>(schema: S, url: string, options?: { readonly maxBytes?: number; readonly accept?: string }) => Effect.Effect<S["Type"], SiteUnavailable>
}

type Site = (url: URL, tools: Tools) => Effect.Effect<Found, SiteUnavailable> | undefined

// ---------------------------------------------------------------------------
// Helpers

const opt = <S extends Schema.Top>(schema: S) => Schema.optionalKey(Schema.NullOr(schema))

/** Escapes text for HTML. */
const esc = (value: string | number) =>
  String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

/** Plain text as paragraphs, keeping its line breaks. */
const paragraphs = (value: string) =>
  value.trim() === "" ? "" : value.trim().split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("")

const markdownToHtml = (markdown: string) => marked.parse(markdown, { async: false, gfm: true })

/** The text of some HTML, such as a title with entities in it. */
const plain = (html: string) => {
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`)
  return ((document as unknown as Document).body.textContent ?? "").replace(/\s+/g, " ").trim()
}

const count = (n: number | null | undefined, one: string, many = `${one}s`) =>
  n == null ? undefined : `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`

/** An ISO date such as `2024-03-21`, from a date string or Unix seconds. */
const day = (value: string | number | null | undefined) => {
  if (value == null || value === "") return undefined
  const input = typeof value === "number" ? value * 1000 : value
  return Option.getOrUndefined(Option.map(DateTime.make(input), DateTime.formatIsoDateUtc))
}

const link = (href: string | null | undefined, label: string) =>
  href == null || href === "" ? esc(label) : `<a href="${esc(href)}">${esc(label)}</a>`

/** A line of facts joined by dots, skipping the missing ones. Each part is HTML. */
const facts = (...parts: ReadonlyArray<string | undefined | null | false>) => {
  const kept = parts.filter((part): part is string => typeof part === "string" && part !== "")
  return kept.length === 0 ? "" : `<p>${kept.join(" · ")}</p>`
}

/** A short title for a post: who wrote it and its first line. */
const postTitle = (author: string, text: string) => {
  const line = text.replace(/\s+/g, " ").trim()
  const short = line.length > 100 ? `${line.slice(0, 99).trimEnd()}…` : line
  return short === "" ? author : `${author}: ${short}`
}

/** Front matter at the top of a markdown file, such as a model card's YAML. */
const withoutFrontMatter = (markdown: string) => markdown.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n/, "")

interface Comment {
  readonly author: string
  readonly date?: string | undefined
  readonly url?: string | undefined
  readonly points?: number | undefined
  /** The comment as HTML. */
  readonly html: string
  readonly replies?: ReadonlyArray<Comment>
}

const commentHtml = (comment: Comment): string =>
  `<blockquote>${
    facts(
      `<strong>${esc(comment.author)}</strong>`,
      comment.date === undefined ? undefined : link(comment.url, comment.date),
      count(comment.points, "point")
    )
  }${comment.html}${(comment.replies ?? []).map(commentHtml).join("")}</blockquote>`

/** A section of comments, each a quote holding its replies. */
const commentsHtml = (comments: ReadonlyArray<Comment>, heading = "Comments") =>
  comments.length === 0 ? "" : `<h2>${esc(heading)}</h2>${comments.map(commentHtml).join("")}`

/** Top comments kept per level, so a thread stays readable. */
const topComments = 20
const repliesPerComment = 3
const replyDepth = 3

/** Trims a comment tree to the top comments and a few replies each. */
const trimThread = (comments: ReadonlyArray<Comment>, depth = 0): ReadonlyArray<Comment> =>
  comments.slice(0, depth === 0 ? topComments : repliesPerComment).map((comment) => ({
    ...comment,
    replies: depth + 1 >= replyDepth ? [] : trimThread(comment.replies ?? [], depth + 1)
  }))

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

/**
 * Turns HTML from an API into markdown. Scripts, styles and embeds are
 * dropped, and links and images resolve to absolute addresses first.
 */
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

// ---------------------------------------------------------------------------
// Code hosts

/** GitHub paths that are pages of GitHub itself, not an owner. */
const githubPages = new Set([
  "about", "apps", "codespaces", "collections", "contact", "customer-stories", "enterprise", "events", "explore",
  "features", "issues", "login", "marketplace", "new", "notifications", "orgs", "pricing", "pulls", "readme",
  "search", "security", "settings", "site", "sponsors", "topics", "trending", "users"
])

const GithubUser = Schema.Struct({ login: Schema.String })
const GithubRepo = Schema.Struct({
  full_name: Schema.String,
  description: opt(Schema.String),
  html_url: Schema.String,
  homepage: opt(Schema.String),
  stargazers_count: opt(Schema.Finite),
  forks_count: opt(Schema.Finite),
  language: opt(Schema.String),
  topics: opt(Schema.Array(Schema.String)),
  license: opt(Schema.Struct({ spdx_id: opt(Schema.String), name: opt(Schema.String) })),
  default_branch: Schema.String,
  archived: opt(Schema.Boolean)
})
const GithubIssue = Schema.Struct({
  number: Schema.Finite,
  title: Schema.String,
  state: Schema.String,
  html_url: Schema.String,
  user: opt(GithubUser),
  created_at: opt(Schema.String),
  body_html: opt(Schema.String),
  labels: opt(Schema.Array(Schema.Struct({ name: Schema.String }))),
  pull_request: opt(Schema.Unknown),
  reactions: opt(Schema.Struct({ total_count: Schema.Finite }))
})
const GithubComments = Schema.Array(Schema.Struct({
  html_url: Schema.String,
  user: opt(GithubUser),
  created_at: opt(Schema.String),
  body_html: opt(Schema.String),
  reactions: opt(Schema.Struct({ total_count: Schema.Finite }))
}))
const GithubRelease = Schema.Struct({
  name: opt(Schema.String),
  tag_name: Schema.String,
  html_url: Schema.String,
  published_at: opt(Schema.String),
  author: opt(GithubUser),
  body_html: opt(Schema.String)
})
const GithubGist = Schema.Struct({
  description: opt(Schema.String),
  html_url: Schema.String,
  owner: opt(GithubUser),
  created_at: opt(Schema.String),
  files: Schema.Record(Schema.String, Schema.Struct({ filename: Schema.String, language: opt(Schema.String), content: opt(Schema.String) }))
})

const githubHtml = "application/vnd.github.html+json"
const gistFiles = 5
const gistFileChars = 30_000

const githubRepo = (t: Tools, api: string) =>
  Effect.gen(function*() {
    const [repo, readme] = yield* Effect.all([
      t.json(GithubRepo, api),
      t.text(`${api}/readme`, "application/vnd.github.html").pipe(Effect.option)
    ], { concurrency: 2 })
    const license = repo.license?.spdx_id && repo.license.spdx_id !== "NOASSERTION" ? repo.license.spdx_id : undefined
    return {
      title: repo.description ? `${repo.full_name}: ${repo.description}` : repo.full_name,
      siteName: "GitHub",
      imageUrl: `https://opengraph.githubassets.com/1/${repo.full_name}`,
      html: [
        paragraphs(repo.description ?? ""),
        facts(
          count(repo.stargazers_count, "star"),
          count(repo.forks_count, "fork"),
          repo.language && esc(repo.language),
          license && esc(license),
          repo.archived === true && "Archived",
          repo.homepage && link(repo.homepage, repo.homepage.replace(/^https?:\/\//, ""))
        ),
        repo.topics && repo.topics.length > 0 ? `<p>Topics: ${repo.topics.map(esc).join(", ")}</p>` : "",
        Option.getOrElse(readme, () => "")
      ].join(""),
      base: `${repo.html_url}/blob/${repo.default_branch}/`,
      imageBase: `https://raw.githubusercontent.com/${repo.full_name}/${repo.default_branch}/`
    }
  })

const githubIssue = (t: Tools, api: string, repo: string, number: string) =>
  Effect.gen(function*() {
    const [issue, comments] = yield* Effect.all([
      t.json(GithubIssue, `${api}/issues/${number}`, { accept: githubHtml }),
      t.json(GithubComments, `${api}/issues/${number}/comments?per_page=30`, { accept: githubHtml }).pipe(Effect.orElseSucceed(() => []))
    ], { concurrency: 2 })
    const kind = issue.pull_request == null ? "Issue" : "Pull request"
    return {
      title: `${issue.title} · ${kind} #${issue.number} · ${repo}`,
      siteName: "GitHub",
      imageUrl: `https://opengraph.githubassets.com/1/${repo}/${issue.pull_request == null ? "issues" : "pull"}/${issue.number}`,
      html: [
        facts(
          `${kind} #${issue.number} in ${link(`https://github.com/${repo}`, repo)}`,
          esc(issue.state),
          issue.user && `opened by <strong>${esc(issue.user.login)}</strong>`,
          day(issue.created_at)
        ),
        issue.labels && issue.labels.length > 0 ? `<p>Labels: ${issue.labels.map((label) => esc(label.name)).join(", ")}</p>` : "",
        issue.body_html ?? "",
        commentsHtml(comments.map((comment) => ({
          author: comment.user?.login ?? "ghost",
          date: day(comment.created_at),
          url: comment.html_url,
          html: comment.body_html ?? ""
        })))
      ].join(""),
      base: issue.html_url
    }
  })

const githubRelease = (t: Tools, api: string, repo: string, tag: string) =>
  t.json(GithubRelease, `${api}/releases/tags/${encodeURIComponent(tag)}`, { accept: githubHtml }).pipe(Effect.map((release) => ({
    title: `${release.name || release.tag_name} · ${repo}`,
    siteName: "GitHub",
    imageUrl: `https://opengraph.githubassets.com/1/${repo}/releases/tag/${encodeURIComponent(release.tag_name)}`,
    html: facts(
      `Release ${esc(release.tag_name)} of ${link(`https://github.com/${repo}`, repo)}`,
      release.author && `by <strong>${esc(release.author.login)}</strong>`,
      day(release.published_at)
    ) + (release.body_html ?? ""),
    base: release.html_url
  })))

const githubGist = (t: Tools, id: string) =>
  t.json(GithubGist, `https://api.github.com/gists/${id}`).pipe(Effect.map((gist) => {
    const files = Object.values(gist.files).slice(0, gistFiles)
    const first = files[0]?.filename ?? "Gist"
    return {
      title: gist.description || first,
      siteName: "GitHub Gist",
      html: [
        facts(gist.owner && `by <strong>${esc(gist.owner.login)}</strong>`, day(gist.created_at), count(Object.keys(gist.files).length, "file")),
        ...files.map((file) => {
          const content = (file.content ?? "").slice(0, gistFileChars)
          const body = file.language === "Markdown"
            ? markdownToHtml(content)
            : `<pre><code class="language-${esc((file.language ?? "").toLowerCase())}">${esc(content)}</code></pre>`
          return `<h2>${esc(file.filename)}</h2>${body}`
        })
      ].join(""),
      base: gist.html_url
    }
  }))

const github: Site = (url, t) => {
  if (url.hostname === "gist.github.com") {
    const id = /^\/(?:[\w.-]+\/)?([0-9a-f]{20,})\/?$/i.exec(url.pathname)?.[1]
    return id === undefined ? undefined : githubGist(t, id)
  }
  if (siteKey(url.hostname) !== "github.com") return undefined
  const [owner, name, kind, ...rest] = url.pathname.split("/").filter(Boolean).map(decodeURIComponent)
  if (owner === undefined || name === undefined || githubPages.has(owner.toLowerCase())) return undefined
  const repo = `${owner}/${name.replace(/\.git$/, "")}`
  const api = `https://api.github.com/repos/${repo}`
  if (kind === undefined) return githubRepo(t, api)
  if ((kind === "issues" || kind === "pull") && rest[0] !== undefined && /^\d+$/.test(rest[0])) return githubIssue(t, api, repo, rest[0])
  if (kind === "releases" && rest[0] === "tag" && rest.length > 1) return githubRelease(t, api, repo, rest.slice(1).join("/"))
  return undefined
}

const GitlabProject = Schema.Struct({
  name_with_namespace: Schema.String,
  path_with_namespace: Schema.String,
  description: opt(Schema.String),
  web_url: Schema.String,
  readme_url: opt(Schema.String),
  default_branch: opt(Schema.String),
  star_count: opt(Schema.Finite),
  forks_count: opt(Schema.Finite),
  topics: opt(Schema.Array(Schema.String)),
  avatar_url: opt(Schema.String)
})

const gitlabPages = new Set(["explore", "users", "dashboard", "help", "groups", "search", "projects", "admin", "-"])

const gitlab: Site = (url, t) => {
  if (siteKey(url.hostname) !== "gitlab.com") return undefined
  const path = url.pathname.replace(/\/+$/, "").replace(/^\//, "")
  const parts = path.split("/")
  if (parts.length < 2 || path.includes("/-/") || gitlabPages.has(parts[0]!)) return undefined
  return Effect.gen(function*() {
    const project = yield* t.json(GitlabProject, `https://gitlab.com/api/v4/projects/${encodeURIComponent(path)}`)
    const readme = project.readme_url
      ? yield* t.text(project.readme_url.replace("/-/blob/", "/-/raw/"), "text/plain").pipe(Effect.option)
      : Option.none()
    const branch = project.default_branch ?? "main"
    return {
      title: project.description ? `${project.name_with_namespace}: ${project.description}` : project.name_with_namespace,
      siteName: "GitLab",
      imageUrl: project.avatar_url,
      html: [
        paragraphs(project.description ?? ""),
        facts(count(project.star_count, "star"), count(project.forks_count, "fork")),
        project.topics && project.topics.length > 0 ? `<p>Topics: ${project.topics.map(esc).join(", ")}</p>` : "",
        Option.match(readme, { onNone: () => "", onSome: markdownToHtml })
      ].join(""),
      base: `${project.web_url}/-/blob/${branch}/`,
      imageBase: `${project.web_url}/-/raw/${branch}/`
    }
  })
}

// ---------------------------------------------------------------------------
// Papers

/** An arXiv ID such as `1706.03762v7` or `hep-th/9901001`. */
const arxivId = /^((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(?:v\d+)?)$/i
const pdfMaxBytes = 30 * 1024 * 1024

const arxiv = (t: Tools, id: string) =>
  Effect.gen(function*() {
    const xml = yield* t.text(`https://export.arxiv.org/api/query?id_list=${encodeURIComponent(id)}`, "application/atom+xml")
    const feed = new DOMParser().parseFromString(xml, "text/xml") as unknown as Document
    const entry = feed.getElementsByTagName("entry")[0]
    const field = (name: string) => (entry?.getElementsByTagName(name)[0]?.textContent ?? "").replace(/\s+/g, " ").trim()
    if (entry === undefined || !field("id").includes("arxiv.org/abs/")) return yield* unavailable()
    const authors = [...entry.getElementsByTagName("author")].map((author) => author.getElementsByTagName("name")[0]?.textContent?.trim() ?? "")
    const categories = [...entry.getElementsByTagName("category")].map((category) => category.getAttribute("term") ?? "").filter(Boolean)
    const pdfUrl = `https://arxiv.org/pdf/${id}`
    // The full text makes the paper searchable; the abstract is enough when it can't be read.
    const pdf = yield* t.get(pdfUrl, { accept: "application/pdf", maxBytes: pdfMaxBytes }).pipe(
      Effect.flatMap((page) => t.readPdf(page.body)),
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

const arxivSite: Site = (url, t) => {
  if (siteKey(url.hostname) === "arxiv.org" || url.hostname === "export.arxiv.org") {
    const id = /^\/(?:abs|html)\/(.+?)\/?$/.exec(url.pathname)?.[1]
    return id !== undefined && arxivId.test(id) ? arxiv(t, id) : undefined
  }
  // Hugging Face's paper pages are arXiv papers.
  if (siteKey(url.hostname) === "huggingface.co") {
    const id = /^\/papers\/([\d.]+(?:v\d+)?)\/?$/.exec(url.pathname)?.[1]
    return id !== undefined && arxivId.test(id) ? arxiv(t, id) : undefined
  }
  return undefined
}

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

const preprint: Site = (url, t) => {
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

/** A DOI link, read from Crossref; arXiv's DOIs go to arXiv. */
const doi: Site = (url, t) => {
  if (!/^(dx\.)?doi\.org$/i.test(siteKey(url.hostname))) return undefined
  const id = decodeURIComponent(url.pathname.slice(1))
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

// ---------------------------------------------------------------------------
// Forums and Q&A

interface HnItem {
  readonly id: number
  readonly author?: string | null | undefined
  readonly title?: string | null | undefined
  readonly url?: string | null | undefined
  readonly text?: string | null | undefined
  readonly points?: number | null | undefined
  readonly created_at?: string | null | undefined
  readonly children?: ReadonlyArray<HnItem> | null | undefined
}
const HnItem: Schema.Codec<HnItem> = Schema.Struct({
  id: Schema.Finite,
  author: opt(Schema.String),
  title: opt(Schema.String),
  url: opt(Schema.String),
  text: opt(Schema.String),
  points: opt(Schema.Finite),
  created_at: opt(Schema.String),
  children: opt(Schema.Array(Schema.suspend((): Schema.Codec<HnItem> => HnItem)))
})

const hnComments = (items: ReadonlyArray<HnItem>): ReadonlyArray<Comment> =>
  items.filter((item) => item.author && item.text).map((item) => ({
    author: item.author!,
    date: day(item.created_at),
    url: `https://news.ycombinator.com/item?id=${item.id}`,
    html: item.text!,
    replies: hnComments(item.children ?? [])
  }))

const hackerNews: Site = (url, t) => {
  const id = url.hostname === "news.ycombinator.com" && url.pathname === "/item" ? url.searchParams.get("id") : null
  if (id === null || !/^\d+$/.test(id)) return undefined
  return t.json(HnItem, `https://hn.algolia.com/api/v1/items/${id}`).pipe(Effect.map((item) => {
    const isComment = !item.title
    return {
      title: item.title || postTitle(item.author ?? "Hacker News", plain(item.text ?? "")),
      siteName: "Hacker News",
      html: [
        facts(
          item.url && link(item.url, new URL(item.url).hostname.replace(/^www\./, "")),
          count(item.points, "point"),
          item.author && `by <strong>${esc(item.author)}</strong>`,
          day(item.created_at)
        ),
        item.text ?? "",
        commentsHtml(trimThread(hnComments(item.children ?? [])), isComment ? "Replies" : "Comments")
      ].join(""),
      base: url.href
    }
  }))
}

interface RedditThing {
  readonly kind: string
  readonly data: {
    readonly title?: string | null | undefined
    readonly author?: string | null | undefined
    readonly subreddit_name_prefixed?: string | null | undefined
    readonly selftext_html?: string | null | undefined
    readonly body_html?: string | null | undefined
    readonly url?: string | null | undefined
    readonly is_self?: boolean | null | undefined
    readonly score?: number | null | undefined
    readonly num_comments?: number | null | undefined
    readonly created_utc?: number | null | undefined
    readonly permalink?: string | null | undefined
    readonly thumbnail?: string | null | undefined
    readonly replies?: RedditListing | "" | null | undefined
    readonly children?: ReadonlyArray<RedditThing> | null | undefined
  }
}
interface RedditListing {
  readonly kind: string
  readonly data: { readonly children: ReadonlyArray<RedditThing> }
}
const RedditListing: Schema.Codec<RedditListing> = Schema.Struct({
  kind: Schema.String,
  data: Schema.Struct({ children: Schema.Array(Schema.suspend((): Schema.Codec<RedditThing> => RedditThing)) })
})
const RedditThing: Schema.Codec<RedditThing> = Schema.Struct({
  kind: Schema.String,
  data: Schema.Struct({
    title: opt(Schema.String),
    author: opt(Schema.String),
    subreddit_name_prefixed: opt(Schema.String),
    selftext_html: opt(Schema.String),
    body_html: opt(Schema.String),
    url: opt(Schema.String),
    is_self: opt(Schema.Boolean),
    score: opt(Schema.Finite),
    num_comments: opt(Schema.Finite),
    created_utc: opt(Schema.Finite),
    permalink: opt(Schema.String),
    thumbnail: opt(Schema.String),
    replies: opt(Schema.Union([Schema.Literal(""), Schema.suspend((): Schema.Codec<RedditListing> => RedditListing)])),
    children: opt(Schema.Array(Schema.suspend((): Schema.Codec<RedditThing> => RedditThing)))
  })
})
const RedditOembed = Schema.Struct({ title: opt(Schema.String), author_name: opt(Schema.String) })

/** Reddit escapes its HTML fields once more, as text. */
const unescapeHtml = (value: string) =>
  value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")

const redditComments = (things: ReadonlyArray<RedditThing>): ReadonlyArray<Comment> =>
  things.filter((thing) => thing.kind === "t1" && thing.data.author && thing.data.body_html).map(({ data }) => ({
    author: data.author!,
    date: day(data.created_utc),
    url: data.permalink ? `https://www.reddit.com${data.permalink}` : undefined,
    points: data.score ?? undefined,
    html: unescapeHtml(data.body_html!),
    replies: data.replies ? redditComments(data.replies.data.children) : []
  }))

const reddit: Site = (url, t) => {
  if (!/(^|\.)reddit\.com$/i.test(url.hostname)) return undefined
  const path = /^\/r\/[\w-]+\/comments\/\w+(?:\/[^/]+)?/.exec(url.pathname)?.[0]
  if (path === undefined) return undefined
  const page = `https://www.reddit.com${path}/`
  const fromJson = t.json(Schema.Array(RedditListing), `https://www.reddit.com${path}.json?raw_json=1&limit=60&depth=4&sort=top`).pipe(
    Effect.flatMap(([post, comments]) => {
      const data = post?.data.children[0]?.data
      if (data === undefined || !data.title) return Effect.fail(unavailable())
      return Effect.succeed({
        title: data.title,
        siteName: "Reddit",
        imageUrl: data.thumbnail?.startsWith("http") ? data.thumbnail : null,
        html: [
          facts(
            data.subreddit_name_prefixed && esc(data.subreddit_name_prefixed),
            data.author && `by <strong>${esc(data.author)}</strong>`,
            count(data.score, "point"),
            day(data.created_utc)
          ),
          data.is_self === false && data.url ? `<p>${link(data.url, data.url)}</p>` : "",
          data.selftext_html ? unescapeHtml(data.selftext_html) : "",
          commentsHtml(trimThread(redditComments(comments?.data.children ?? [])))
        ].join(""),
        base: page
      })
    })
  )
  // Reddit often refuses its JSON to servers; its oEmbed still names the post.
  const fromOembed = t.json(RedditOembed, `https://www.reddit.com/oembed?url=${encodeURIComponent(page)}`).pipe(
    Effect.flatMap((post) =>
      post.title
        ? Effect.succeed({
          title: post.title,
          siteName: "Reddit",
          html: facts(`r/${esc(path.split("/")[2]!)}`, post.author_name && `by <strong>${esc(post.author_name)}</strong>`),
          base: page
        })
        : Effect.fail(unavailable())
    )
  )
  return fromJson.pipe(Effect.catch(() => fromOembed))
}

const LobstersStory = Schema.Struct({
  title: Schema.String,
  url: opt(Schema.String),
  score: opt(Schema.Finite),
  created_at: opt(Schema.String),
  submitter_user: opt(Schema.Union([Schema.String, Schema.Struct({ username: Schema.String })])),
  tags: opt(Schema.Array(Schema.String)),
  description: opt(Schema.String),
  comments: opt(Schema.Array(Schema.Struct({
    short_id: Schema.String,
    comment: Schema.String,
    score: opt(Schema.Finite),
    depth: Schema.Finite,
    commenting_user: Schema.Union([Schema.String, Schema.Struct({ username: Schema.String })]),
    created_at: opt(Schema.String),
    url: opt(Schema.String)
  })))
})

const username = (user: string | { readonly username: string }) => typeof user === "string" ? user : user.username

const lobsters: Site = (url, t) => {
  const id = url.hostname === "lobste.rs" ? /^\/s\/(\w+)/.exec(url.pathname)?.[1] : undefined
  if (id === undefined) return undefined
  return t.json(LobstersStory, `https://lobste.rs/s/${id}.json`).pipe(Effect.map((story) => {
    // Comments come flat, in thread order, with their depth.
    const roots: Array<Comment & { replies: Array<Comment> }> = []
    const stack: Array<Comment & { replies: Array<Comment> }> = []
    for (const c of story.comments ?? []) {
      const comment = { author: username(c.commenting_user), date: day(c.created_at), url: c.url ?? undefined, points: c.score ?? undefined, html: c.comment, replies: [] as Array<Comment> }
      stack.length = c.depth
      const parent = stack[c.depth - 1]
      if (parent === undefined) roots.push(comment)
      else parent.replies.push(comment)
      stack[c.depth] = comment
    }
    return {
      title: story.title,
      siteName: "Lobsters",
      html: [
        facts(
          story.url && link(story.url, new URL(story.url).hostname.replace(/^www\./, "")),
          story.tags && story.tags.map(esc).join(", "),
          count(story.score, "point"),
          story.submitter_user && `by <strong>${esc(username(story.submitter_user))}</strong>`,
          day(story.created_at)
        ),
        story.description ?? "",
        commentsHtml(trimThread(roots))
      ].join(""),
      base: url.href
    }
  }))
}

/** Stack Exchange sites by host; any `*.stackexchange.com` works too. */
const stackSites: Record<string, string> = {
  "stackoverflow.com": "stackoverflow",
  "superuser.com": "superuser",
  "serverfault.com": "serverfault",
  "askubuntu.com": "askubuntu",
  "mathoverflow.net": "mathoverflow.net",
  "stackapps.com": "stackapps"
}

const StackOwner = Schema.Struct({ display_name: opt(Schema.String) })
const StackQuestions = Schema.Struct({
  items: Schema.Array(Schema.Struct({
    title: Schema.String,
    link: Schema.String,
    body: opt(Schema.String),
    score: opt(Schema.Finite),
    tags: opt(Schema.Array(Schema.String)),
    owner: opt(StackOwner),
    creation_date: opt(Schema.Finite),
    answer_count: opt(Schema.Finite)
  }))
})
const StackAnswers = Schema.Struct({
  items: Schema.Array(Schema.Struct({
    answer_id: Schema.Finite,
    body: opt(Schema.String),
    score: opt(Schema.Finite),
    is_accepted: opt(Schema.Boolean),
    owner: opt(StackOwner),
    creation_date: opt(Schema.Finite)
  }))
})

const stackExchange: Site = (url, t) => {
  const host = siteKey(url.hostname)
  const site = stackSites[host] ?? /^([\w-]+)\.stackexchange\.com$/.exec(host)?.[1]
  const id = /^\/(?:questions|q)\/(\d+)/.exec(url.pathname)?.[1]
  if (site === undefined || id === undefined || site === "meta" || site === "api") return undefined
  const api = `https://api.stackexchange.com/2.3/questions/${id}`
  const query = `site=${encodeURIComponent(site)}&filter=withbody`
  return Effect.gen(function*() {
    const [{ items: [question] }, { items: answers }] = yield* Effect.all([
      t.json(StackQuestions, `${api}?${query}`),
      t.json(StackAnswers, `${api}/answers?${query}&sort=votes&order=desc&pagesize=5`).pipe(Effect.orElseSucceed(() => ({ items: [] })))
    ], { concurrency: 2 })
    if (question === undefined) return yield* unavailable()
    return {
      title: plain(question.title),
      siteName: host === "stackoverflow.com" ? "Stack Overflow" : host,
      html: [
        facts(
          question.tags && question.tags.map(esc).join(", "),
          count(question.score, "vote"),
          question.owner?.display_name && `asked by <strong>${esc(plain(question.owner.display_name))}</strong>`,
          day(question.creation_date)
        ),
        question.body ?? "",
        answers.length === 0 ? "" : `<h2>${answers.length === 1 ? "Answer" : "Top answers"}</h2>`,
        ...answers.map((answer) =>
          `<h3>${answer.is_accepted ? "Accepted answer" : "Answer"} · ${esc(count(answer.score, "vote") ?? "")}${
            answer.owner?.display_name ? ` · ${esc(plain(answer.owner.display_name))}` : ""
          }</h3>${answer.body ?? ""}`
        )
      ].join(""),
      base: question.link
    }
  })
}

const DevArticle = Schema.Struct({
  title: Schema.String,
  url: Schema.String,
  body_html: opt(Schema.String),
  social_image: opt(Schema.String),
  cover_image: opt(Schema.String),
  published_at: opt(Schema.String),
  reading_time_minutes: opt(Schema.Finite),
  tags: opt(Schema.Union([Schema.Array(Schema.String), Schema.String])),
  user: opt(Schema.Struct({ name: opt(Schema.String) }))
})

const devTo: Site = (url, t) => {
  const match = siteKey(url.hostname) === "dev.to" ? /^\/([\w-]+)\/([\w-]+)\/?$/.exec(url.pathname) : null
  if (match === null) return undefined
  return t.json(DevArticle, `https://dev.to/api/articles/${match[1]}/${match[2]}`).pipe(Effect.map((article) => ({
    title: article.title,
    siteName: "DEV Community",
    imageUrl: article.cover_image ?? article.social_image,
    html: facts(
      article.user?.name && `by <strong>${esc(article.user.name)}</strong>`,
      day(article.published_at),
      article.reading_time_minutes ? `${article.reading_time_minutes} min read` : undefined,
      Array.isArray(article.tags) ? article.tags.map(esc).join(", ") : undefined
    ) + (article.body_html ?? ""),
    base: article.url
  })))
}

// ---------------------------------------------------------------------------
// Social

const Oembed = Schema.Struct({
  title: opt(Schema.String),
  author_name: opt(Schema.String),
  author_url: opt(Schema.String),
  provider_name: opt(Schema.String),
  description: opt(Schema.String),
  thumbnail_url: opt(Schema.String),
  html: opt(Schema.String),
  duration: opt(Schema.Finite),
  upload_date: opt(Schema.String)
})

const x: Site = (url, t) => {
  if (!/^(www\.|mobile\.)?(x|twitter)\.com$/i.test(url.hostname)) return undefined
  const match = /^\/(\w{1,15})\/status(?:es)?\/(\d+)/.exec(url.pathname)
  if (match === null) return undefined
  const post = `https://twitter.com/${match[1]}/status/${match[2]}`
  return t.json(Oembed, `https://publish.twitter.com/oembed?url=${encodeURIComponent(post)}&omit_script=1&dnt=true`).pipe(Effect.flatMap((embed) => {
    // The embed is a quote of the post, then its author and date.
    const { document } = parseHTML(`<!doctype html><html><body>${embed.html ?? ""}</body></html>`)
    const text = (document as unknown as Document).querySelector("blockquote > p")
    if (text === null) return Effect.fail(unavailable())
    for (const anchor of text.querySelectorAll("a[href]")) {
      // Shortened links show their real address as their text.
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

interface BskyPost {
  readonly uri: string
  readonly author: { readonly handle: string; readonly displayName?: string | null | undefined; readonly avatar?: string | null | undefined }
  readonly record: { readonly text?: string | null | undefined; readonly createdAt?: string | null | undefined }
  readonly embed?: {
    readonly images?: ReadonlyArray<{ readonly fullsize: string; readonly alt?: string | null | undefined }> | null | undefined
    readonly external?: { readonly uri: string; readonly title?: string | null | undefined } | null | undefined
    readonly media?: { readonly images?: ReadonlyArray<{ readonly fullsize: string; readonly alt?: string | null | undefined }> | null | undefined } | null | undefined
  } | null | undefined
  readonly likeCount?: number | null | undefined
}
interface BskyThread {
  readonly post?: BskyPost | null | undefined
  readonly replies?: ReadonlyArray<BskyThread> | null | undefined
}
const BskyImages = opt(Schema.Array(Schema.Struct({ fullsize: Schema.String, alt: opt(Schema.String) })))
const BskyPost = Schema.Struct({
  uri: Schema.String,
  author: Schema.Struct({ handle: Schema.String, displayName: opt(Schema.String), avatar: opt(Schema.String) }),
  record: Schema.Struct({ text: opt(Schema.String), createdAt: opt(Schema.String) }),
  embed: opt(Schema.Struct({
    images: BskyImages,
    external: opt(Schema.Struct({ uri: Schema.String, title: opt(Schema.String) })),
    media: opt(Schema.Struct({ images: BskyImages }))
  })),
  likeCount: opt(Schema.Finite)
})
const BskyThread: Schema.Codec<BskyThread> = Schema.Struct({
  post: opt(BskyPost),
  replies: opt(Schema.Array(Schema.suspend((): Schema.Codec<BskyThread> => BskyThread)))
})

const bskyPostUrl = (post: BskyPost) => `https://bsky.app/profile/${post.author.handle}/post/${post.uri.split("/").at(-1)}`

const bskyBody = (post: BskyPost) => {
  const images = post.embed?.images ?? post.embed?.media?.images ?? []
  return [
    paragraphs(post.record.text ?? ""),
    ...images.map((image) => `<p><img src="${esc(image.fullsize)}" alt="${esc(image.alt ?? "")}"></p>`),
    post.embed?.external ? `<p>${link(post.embed.external.uri, post.embed.external.title || post.embed.external.uri)}</p>` : ""
  ].join("")
}

const bskyReplies = (threads: ReadonlyArray<BskyThread>): ReadonlyArray<Comment> =>
  threads
    .filter((thread): thread is BskyThread & { post: BskyPost } => thread.post != null)
    .toSorted((a, b) => (b.post.likeCount ?? 0) - (a.post.likeCount ?? 0))
    .map((thread) => ({
      author: thread.post.author.displayName || `@${thread.post.author.handle}`,
      date: day(thread.post.record.createdAt),
      url: bskyPostUrl(thread.post),
      html: bskyBody(thread.post),
      replies: bskyReplies(thread.replies ?? [])
    }))

const bluesky: Site = (url, t) => {
  const match = url.hostname === "bsky.app" ? /^\/profile\/([^/]+)\/post\/(\w+)/.exec(url.pathname) : null
  if (match === null) return undefined
  const uri = `at://${match[1]}/app.bsky.feed.post/${match[2]}`
  return t.json(Schema.Struct({ thread: BskyThread }), `https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?uri=${encodeURIComponent(uri)}&depth=3&parentHeight=0`).pipe(
    Effect.flatMap(({ thread }) => {
      const post = thread.post
      if (post == null) return Effect.fail(unavailable())
      const name = post.author.displayName || `@${post.author.handle}`
      return Effect.succeed({
        title: postTitle(name, post.record.text ?? ""),
        siteName: "Bluesky",
        faviconUrl: "https://bsky.app/static/favicon-32x32.png",
        imageUrl: (post.embed?.images ?? post.embed?.media?.images)?.[0]?.fullsize ?? post.author.avatar,
        html: [
          bskyBody(post),
          facts(`<strong>${esc(name)}</strong> (@${esc(post.author.handle)})`, day(post.record.createdAt), count(post.likeCount, "like")),
          commentsHtml(trimThread(bskyReplies(thread.replies ?? [])), "Replies")
        ].join(""),
        base: url.href
      })
    })
  )
}

const MastodonStatus = Schema.Struct({
  id: Schema.String,
  url: opt(Schema.String),
  content: Schema.String,
  spoiler_text: opt(Schema.String),
  created_at: opt(Schema.String),
  in_reply_to_id: opt(Schema.String),
  favourites_count: opt(Schema.Finite),
  account: Schema.Struct({ acct: Schema.String, display_name: opt(Schema.String), avatar: opt(Schema.String) }),
  media_attachments: opt(Schema.Array(Schema.Struct({ type: Schema.String, url: opt(Schema.String), description: opt(Schema.String) })))
})
type MastodonStatus = typeof MastodonStatus.Type

const mastodonBody = (status: MastodonStatus) =>
  [
    status.spoiler_text ? `<p><em>${esc(status.spoiler_text)}</em></p>` : "",
    status.content,
    ...(status.media_attachments ?? []).filter((media) => media.type === "image" && media.url).map((media) =>
      `<p><img src="${esc(media.url!)}" alt="${esc(media.description ?? "")}"></p>`
    )
  ].join("")

/**
 * A post on Mastodon or another server with Mastodon's API, such as
 * `https://mastodon.social/@Gargron/1234`.
 */
const mastodon: Site = (url, t) => {
  const id = /^\/@[\w.]+(?:@[\w.-]+)?\/(\d{6,})\/?$/.exec(url.pathname)?.[1]
  if (id === undefined) return undefined
  const api = `${url.origin}/api/v1/statuses/${id}`
  return Effect.gen(function*() {
    const [status, context] = yield* Effect.all([
      t.json(MastodonStatus, api),
      t.json(Schema.Struct({ descendants: Schema.Array(MastodonStatus) }), `${api}/context`).pipe(Effect.orElseSucceed(() => ({ descendants: [] })))
    ], { concurrency: 2 })
    const name = status.account.display_name || `@${status.account.acct}`
    const byParent = new Map<string, Array<MastodonStatus>>()
    for (const reply of context.descendants) {
      const list = byParent.get(reply.in_reply_to_id ?? "") ?? []
      list.push(reply)
      byParent.set(reply.in_reply_to_id ?? "", list)
    }
    const replies = (parent: string, seen: ReadonlySet<string>): ReadonlyArray<Comment> =>
      (byParent.get(parent) ?? []).filter((reply) => !seen.has(reply.id)).map((reply) => ({
        author: reply.account.display_name || `@${reply.account.acct}`,
        date: day(reply.created_at),
        url: reply.url ?? undefined,
        html: mastodonBody(reply),
        replies: replies(reply.id, new Set([...seen, reply.id]))
      }))
    return {
      title: postTitle(name, plain(status.spoiler_text || status.content)),
      siteName: url.hostname.replace(/^www\./, ""),
      // Mastodon's icon sits at a different address on every server.
      faviconUrl: null,
      imageUrl: status.media_attachments?.find((media) => media.type === "image")?.url ?? status.account.avatar,
      html: [
        mastodonBody(status),
        facts(`<strong>${esc(name)}</strong> (@${esc(status.account.acct)})`, day(status.created_at), count(status.favourites_count, "favourite")),
        commentsHtml(trimThread(replies(status.id, new Set([status.id]))), "Replies")
      ].join(""),
      base: url.href
    }
  })
}

// ---------------------------------------------------------------------------
// Video and podcasts

const vimeo: Site = (url, t) => {
  if (siteKey(url.hostname) !== "vimeo.com" || !/^\/(?:channels\/[\w-]+\/|groups\/[\w-]+\/videos\/)?\d+/.test(url.pathname)) return undefined
  return t.json(Oembed, `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(url.href)}`).pipe(Effect.map((video) => ({
    title: video.title ?? url.href,
    siteName: "Vimeo",
    imageUrl: video.thumbnail_url?.replace(/_\d+x\d+(?=\?|$)/, ""),
    html: facts(
      video.author_name && `by ${link(video.author_url, video.author_name)}`,
      day(video.upload_date?.replace(" ", "T")),
      video.duration ? `${Math.round(video.duration / 60)} min` : undefined
    ) + paragraphs(video.description ?? ""),
    base: url.href
  })))
}

const ItunesLookup = Schema.Struct({
  results: Schema.Array(Schema.Struct({
    wrapperType: opt(Schema.String),
    kind: opt(Schema.String),
    trackId: opt(Schema.Finite),
    trackName: opt(Schema.String),
    collectionName: opt(Schema.String),
    artistName: opt(Schema.String),
    description: opt(Schema.String),
    releaseDate: opt(Schema.String),
    trackTimeMillis: opt(Schema.Finite),
    artworkUrl600: opt(Schema.String),
    genres: opt(Schema.Array(Schema.Union([Schema.String, Schema.Struct({ name: Schema.String })])))
  }))
})

const applePodcasts: Site = (url, t) => {
  if (url.hostname !== "podcasts.apple.com") return undefined
  const show = /\/id(\d+)/.exec(url.pathname)?.[1]
  if (show === undefined) return undefined
  const episode = url.searchParams.get("i")
  return t.json(ItunesLookup, `https://itunes.apple.com/lookup?id=${show}&entity=podcastEpisode&limit=200`).pipe(Effect.flatMap(({ results }) => {
    const podcast = results.find((result) => result.wrapperType === "track")
    if (podcast === undefined) return Effect.fail(unavailable())
    const episodes = results.filter((result) => result.wrapperType === "podcastEpisode")
    if (episode !== null) {
      const found = episodes.find((result) => String(result.trackId) === episode)
      if (found === undefined) return Effect.fail(unavailable())
      return Effect.succeed({
        title: found.trackName ?? podcast.collectionName ?? "Podcast episode",
        siteName: "Apple Podcasts",
        imageUrl: found.artworkUrl600 ?? podcast.artworkUrl600,
        html: facts(
          podcast.collectionName && link(`https://podcasts.apple.com/podcast/id${show}`, podcast.collectionName),
          day(found.releaseDate),
          found.trackTimeMillis ? `${Math.round(found.trackTimeMillis / 60000)} min` : undefined
        ) + paragraphs(found.description ?? ""),
        base: url.href
      })
    }
    return Effect.succeed({
      title: podcast.collectionName ?? podcast.trackName ?? "Podcast",
      siteName: "Apple Podcasts",
      imageUrl: podcast.artworkUrl600,
      html: [
        facts(podcast.artistName && esc(podcast.artistName), podcast.genres?.map((g) => esc(typeof g === "string" ? g : g.name)).filter((g) => g !== "Podcasts").join(", ")),
        episodes.length === 0 ? "" : "<h2>Recent episodes</h2>",
        ...episodes.slice(0, 10).map((item) =>
          `<h3>${esc(item.trackName ?? "")}</h3>${facts(day(item.releaseDate))}${paragraphs((item.description ?? "").slice(0, 600))}`
        )
      ].join(""),
      base: url.href
    })
  }))
}

// ---------------------------------------------------------------------------
// Packages, models and images

const NpmPackage = Schema.Struct({
  name: Schema.String,
  description: opt(Schema.String),
  "dist-tags": opt(Schema.Struct({ latest: opt(Schema.String) })),
  homepage: opt(Schema.String),
  license: opt(Schema.Unknown),
  keywords: opt(Schema.Array(Schema.String)),
  readme: opt(Schema.String),
  repository: opt(Schema.Unknown)
})

const npm: Site = (url, t) => {
  const name = siteKey(url.hostname) === "npmjs.com" ? /^\/package\/((?:@[\w.-]+\/)?[\w.-]+)/.exec(decodeURIComponent(url.pathname))?.[1] : undefined
  if (name === undefined) return undefined
  // The whole document holds the readme; big packages run to megabytes.
  return t.json(NpmPackage, `https://registry.npmjs.org/${name.replace("/", "%2F")}`, { maxBytes: 40 * 1024 * 1024 }).pipe(Effect.map((pkg) => {
    const version = pkg["dist-tags"]?.latest
    return {
      title: pkg.description ? `${pkg.name}: ${pkg.description}` : pkg.name,
      siteName: "npm",
      faviconUrl: null,
      html: [
        paragraphs(pkg.description ?? ""),
        facts(
          `<code>npm install ${esc(pkg.name)}</code>`,
          version && `version ${esc(version)}`,
          typeof pkg.license === "string" && esc(pkg.license),
          pkg.homepage && link(pkg.homepage, pkg.homepage.replace(/^https?:\/\//, ""))
        ),
        pkg.keywords && pkg.keywords.length > 0 ? `<p>Keywords: ${pkg.keywords.map(esc).join(", ")}</p>` : "",
        markdownToHtml(pkg.readme ?? "")
      ].join(""),
      base: `https://www.npmjs.com/package/${pkg.name}`
    }
  }))
}

const PypiProject = Schema.Struct({
  info: Schema.Struct({
    name: Schema.String,
    version: opt(Schema.String),
    summary: opt(Schema.String),
    description: opt(Schema.String),
    description_content_type: opt(Schema.String),
    license: opt(Schema.String),
    requires_python: opt(Schema.String),
    project_url: opt(Schema.String)
  })
})

const pypi: Site = (url, t) => {
  const name = siteKey(url.hostname) === "pypi.org" ? /^\/project\/([\w.-]+)/.exec(url.pathname)?.[1] : undefined
  if (name === undefined) return undefined
  return t.json(PypiProject, `https://pypi.org/pypi/${name}/json`).pipe(Effect.map(({ info }) => ({
    title: info.summary ? `${info.name}: ${info.summary}` : info.name,
    siteName: "PyPI",
    html: [
      paragraphs(info.summary ?? ""),
      facts(
        `<code>pip install ${esc(info.name)}</code>`,
        info.version && `version ${esc(info.version)}`,
        info.license && info.license.length < 60 && esc(info.license),
        info.requires_python && `Python ${esc(info.requires_python)}`
      ),
      /markdown/i.test(info.description_content_type ?? "")
        ? markdownToHtml(info.description ?? "")
        : `<pre><code>${esc(info.description ?? "")}</code></pre>`
    ].join(""),
    base: `https://pypi.org/project/${info.name}/`
  })))
}

const Crate = Schema.Struct({
  crate: Schema.Struct({
    name: Schema.String,
    description: opt(Schema.String),
    homepage: opt(Schema.String),
    repository: opt(Schema.String),
    documentation: opt(Schema.String),
    downloads: opt(Schema.Finite),
    default_version: opt(Schema.String),
    max_version: opt(Schema.String)
  })
})

const crates: Site = (url, t) => {
  const name = url.hostname === "crates.io" ? /^\/crates\/([\w-]+)/.exec(url.pathname)?.[1] : undefined
  if (name === undefined) return undefined
  return Effect.gen(function*() {
    const { crate } = yield* t.json(Crate, `https://crates.io/api/v1/crates/${name}`)
    const version = crate.default_version ?? crate.max_version
    const readme = version ? yield* t.text(`https://crates.io/api/v1/crates/${name}/${version}/readme`, "text/html").pipe(Effect.option) : Option.none()
    return {
      title: crate.description ? `${crate.name}: ${crate.description.trim()}` : crate.name,
      siteName: "crates.io",
      html: [
        paragraphs(crate.description ?? ""),
        facts(
          `<code>cargo add ${esc(crate.name)}</code>`,
          version && `version ${esc(version)}`,
          count(crate.downloads, "download"),
          crate.documentation && link(crate.documentation, "docs"),
          crate.repository && link(crate.repository, "repository")
        ),
        Option.getOrElse(readme, () => "")
      ].join(""),
      base: crate.repository ?? `https://crates.io/crates/${crate.name}`
    }
  })
}

const HuggingFaceRepo = Schema.Struct({
  id: Schema.String,
  downloads: opt(Schema.Finite),
  likes: opt(Schema.Finite),
  pipeline_tag: opt(Schema.String),
  library_name: opt(Schema.String),
  sdk: opt(Schema.String),
  cardData: opt(Schema.Struct({ license: opt(Schema.Unknown), title: opt(Schema.String), short_description: opt(Schema.String) }))
})

const huggingFacePages = new Set(["papers", "docs", "blog", "learn", "models", "datasets", "spaces", "settings", "pricing", "tasks", "join", "login"])

const huggingFace: Site = (url, t) => {
  if (siteKey(url.hostname) !== "huggingface.co") return undefined
  const match = /^\/(?:(datasets|spaces)\/)?([\w.-]+)\/([\w.-]+)\/?$/.exec(url.pathname)
  if (match === null || (match[1] === undefined && huggingFacePages.has(match[2]!))) return undefined
  const kind = match[1] ?? "models"
  const id = `${match[2]}/${match[3]}`
  const page = `https://huggingface.co/${kind === "models" ? "" : `${kind}/`}${id}`
  return Effect.gen(function*() {
    const [repo, readme] = yield* Effect.all([
      t.json(HuggingFaceRepo, `https://huggingface.co/api/${kind}/${id}`),
      t.text(`${page}/raw/main/README.md`, "text/plain").pipe(Effect.option)
    ], { concurrency: 2 })
    const noun = kind === "models" ? "model" : kind === "datasets" ? "dataset" : "Space"
    const license = repo.cardData?.license
    return {
      title: repo.cardData?.title ? `${repo.cardData.title} · ${repo.id}` : repo.id,
      siteName: "Hugging Face",
      imageUrl: `https://cdn-thumbnails.huggingface.co/social-thumbnails/${kind === "models" ? "models/" : `${kind}/`}${repo.id}.png`,
      html: [
        facts(
          `A ${noun} by ${esc(repo.id.split("/")[0]!)}`,
          repo.pipeline_tag && esc(repo.pipeline_tag),
          repo.library_name && esc(repo.library_name),
          repo.sdk && esc(repo.sdk),
          typeof license === "string" && esc(license),
          count(repo.downloads, "download"),
          count(repo.likes, "like")
        ),
        paragraphs(repo.cardData?.short_description ?? ""),
        Option.match(readme, { onNone: () => "", onSome: (text) => markdownToHtml(withoutFrontMatter(text)) })
      ].join(""),
      base: `${page}/blob/main/`,
      imageBase: `${page}/resolve/main/`
    }
  })
}

const DockerRepo = Schema.Struct({
  name: Schema.String,
  namespace: Schema.String,
  description: opt(Schema.String),
  full_description: opt(Schema.String),
  star_count: opt(Schema.Finite),
  pull_count: opt(Schema.Finite)
})

const dockerHub: Site = (url, t) => {
  if (url.hostname !== "hub.docker.com") return undefined
  const match = /^\/(?:_\/([\w.-]+)|r\/([\w.-]+)\/([\w.-]+))\/?$/.exec(url.pathname)
  if (match === null) return undefined
  const [namespace, name] = match[1] !== undefined ? ["library", match[1]] : [match[2]!, match[3]!]
  return t.json(DockerRepo, `https://hub.docker.com/v2/repositories/${namespace}/${name}`).pipe(Effect.map((repo) => {
    const image = repo.namespace === "library" ? repo.name : `${repo.namespace}/${repo.name}`
    return {
      title: repo.description ? `${image}: ${repo.description}` : image,
      siteName: "Docker Hub",
      html: [
        facts(`<code>docker pull ${esc(image)}</code>`, count(repo.star_count, "star"), count(repo.pull_count, "pull")),
        markdownToHtml(repo.full_description || repo.description || "")
      ].join(""),
      base: url.href
    }
  }))
}

// ---------------------------------------------------------------------------
// Reading a site

/** In order: the first that claims a link reads it. */
const sites: ReadonlyArray<Site> = [
  github, gitlab, arxivSite, preprint, doi, hackerNews, reddit, lobsters, stackExchange, devTo,
  x, bluesky, mastodon, vimeo, applePodcasts, npm, pypi, crates, huggingFace, dockerHub
]

const decoder = new TextDecoder()

/**
 * Reads a link through its site's API when Aruvi knows the site. Gives
 * `undefined` for other links, and fails when the site's API couldn't be
 * read, so the page itself is fetched instead.
 */
export const extractSite = (input: string, get: Get, readPdf: ReadPdf): Effect.Effect<ExtractedPage, SiteUnavailable> | undefined => {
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
    readPdf,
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
