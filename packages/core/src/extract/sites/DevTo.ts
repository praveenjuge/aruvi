import { siteKey } from "@aruvi/api/urls"
import { Effect, Schema } from "effect"
import { day, esc, facts, opt, type Site } from "./Site.ts"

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

export const devTo: Site = (url, t) => {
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
