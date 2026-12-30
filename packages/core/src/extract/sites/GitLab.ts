import { siteKey } from "@aruvi/api/urls"
import { Effect, Option, Schema } from "effect"
import { count, esc, facts, markdownToHtml, opt, paragraphs, type Site } from "./Site.ts"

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

export const gitlab: Site = (url, t) => {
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
