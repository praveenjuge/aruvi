import { decodeEscapes, siteKey } from "@aruvi/api/urls"
import { Effect, Option, Schema } from "effect"
import { commentsHtml, count, day, esc, facts, link, markdownToHtml, opt, paragraphs, type Site, type Tools } from "./Site.ts"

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

export const github: Site = (url, t) => {
  if (url.hostname === "gist.github.com") {
    const id = /^\/(?:[\w.-]+\/)?([0-9a-f]{20,})\/?$/i.exec(url.pathname)?.[1]
    return id === undefined ? undefined : githubGist(t, id)
  }
  if (siteKey(url.hostname) !== "github.com") return undefined
  const [owner, name, kind, ...rest] = url.pathname.split("/").filter(Boolean).map(decodeEscapes)
  if (owner === undefined || name === undefined || githubPages.has(owner.toLowerCase())) return undefined
  const repo = `${owner}/${name.replace(/\.git$/, "")}`
  const api = `https://api.github.com/repos/${repo}`
  if (kind === undefined) return githubRepo(t, api)
  if ((kind === "issues" || kind === "pull") && rest[0] !== undefined && /^\d+$/.test(rest[0])) return githubIssue(t, api, repo, rest[0])
  if (kind === "releases" && rest[0] === "tag" && rest.length > 1) return githubRelease(t, api, repo, rest.slice(1).join("/"))
  return undefined
}
