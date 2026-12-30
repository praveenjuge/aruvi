import { Effect, Schema } from "effect"
import { type Comment, commentsHtml, count, day, esc, facts, link, opt, type Site, trimThread } from "./Site.ts"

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

export const lobsters: Site = (url, t) => {
  const id = url.hostname === "lobste.rs" ? /^\/s\/(\w+)/.exec(url.pathname)?.[1] : undefined
  if (id === undefined) return undefined
  return t.json(LobstersStory, `https://lobste.rs/s/${id}.json`).pipe(Effect.map((story) => {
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
