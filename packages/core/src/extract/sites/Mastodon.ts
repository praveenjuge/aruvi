import { Effect, Schema } from "effect"
import { type Comment, commentsHtml, count, day, esc, facts, opt, plain, postTitle, type Site, trimThread } from "./Site.ts"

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

export const mastodon: Site = (url, t) => {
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
