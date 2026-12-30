import { Effect, Schema } from "effect"
import { type Comment, commentsHtml, count, day, esc, facts, link, opt, paragraphs, postTitle, type Site, trimThread, unavailable } from "./Site.ts"

const BskyImages = opt(Schema.Array(Schema.Struct({ fullsize: Schema.String, alt: opt(Schema.String) })))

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

interface BskyThread {
  readonly post?: BskyPost | null | undefined
  readonly replies?: ReadonlyArray<BskyThread> | null | undefined
}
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

export const bluesky: Site = (url, t) => {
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
