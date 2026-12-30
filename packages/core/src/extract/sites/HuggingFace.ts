import { siteKey } from "@aruvi/api/urls"
import { Effect, Option, Schema } from "effect"
import { count, esc, facts, markdownToHtml, opt, paragraphs, type Site, withoutFrontMatter } from "./Site.ts"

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

export const huggingFace: Site = (url, t) => {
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
