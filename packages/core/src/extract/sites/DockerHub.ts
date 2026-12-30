import { Effect, Schema } from "effect"
import { count, esc, facts, markdownToHtml, opt, type Site } from "./Site.ts"

const DockerRepo = Schema.Struct({
  name: Schema.String,
  namespace: Schema.String,
  description: opt(Schema.String),
  full_description: opt(Schema.String),
  star_count: opt(Schema.Finite),
  pull_count: opt(Schema.Finite)
})

export const dockerHub: Site = (url, t) => {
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
