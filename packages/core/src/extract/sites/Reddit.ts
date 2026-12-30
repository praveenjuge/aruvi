import { Effect, Schema } from "effect"
import { type Comment, commentsHtml, count, day, esc, facts, link, opt, type Site, trimThread, unavailable } from "./Site.ts"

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

interface RedditListing {
  readonly kind: string
  readonly data: { readonly children: ReadonlyArray<RedditThing> }
}
const RedditListing: Schema.Codec<RedditListing> = Schema.Struct({
  kind: Schema.String,
  data: Schema.Struct({ children: Schema.Array(Schema.suspend((): Schema.Codec<RedditThing> => RedditThing)) })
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

export const reddit: Site = (url, t) => {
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
