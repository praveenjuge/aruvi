import { Effect, Schema } from "effect"
import { type Comment, commentsHtml, count, day, esc, facts, link, opt, plain, postTitle, type Site, trimThread } from "./Site.ts"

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

export const hackerNews: Site = (url, t) => {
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
