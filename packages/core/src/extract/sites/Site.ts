import { escapeHtml } from "@aruvi/api/html"
import { hostOf } from "@aruvi/api/urls"
import { DateTime, Effect, Option, Schema } from "effect"
import { marked } from "marked"
import { parsePiece } from "../Html.ts"
import { FetchFailed, type SafeFetch } from "../SafeFetch.ts"

export type Get = SafeFetch["Service"]["get"]

export class SiteUnavailable extends Schema.TaggedError<SiteUnavailable>()("SiteUnavailable", {
  retryable: Schema.Boolean
}) {}

export const unavailable = (cause?: unknown) => new SiteUnavailable({ retryable: cause instanceof FetchFailed && cause.retryable })

interface Found {
  readonly title: string
  readonly siteName: string
  readonly imageUrl?: string | null | undefined
  readonly faviconUrl?: string | null | undefined
  readonly html: string
  readonly base?: string | undefined
  readonly imageBase?: string | undefined
}

export interface Tools {
  readonly get: Get
  readonly text: (url: string, accept?: string) => Effect.Effect<string, SiteUnavailable>
  readonly json: <S extends Schema.ConstraintDecoder<unknown>>(schema: S, url: string, options?: { readonly maxBytes?: number; readonly accept?: string }) => Effect.Effect<S["Type"], SiteUnavailable>
}

export type Site = (url: URL, tools: Tools) => Effect.Effect<Found, SiteUnavailable> | undefined

export const opt = <S extends Schema.Top>(schema: S) => Schema.optionalKey(Schema.NullOr(schema))

export const esc = (value: string | number) => escapeHtml(String(value))

export const paragraphs = (value: string) =>
  value.trim() === "" ? "" : value.trim().split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("")

export const markdownToHtml = (markdown: string) => marked.parse(markdown, { async: false, gfm: true })

export const plain = (html: string) => (parsePiece(html).body.textContent ?? "").replace(/\s+/g, " ").trim()

export const count = (n: number | null | undefined, one: string, many = `${one}s`) =>
  n == null ? undefined : `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`

export const day = (value: string | number | null | undefined) => {
  if (value == null || value === "") return undefined
  const input = typeof value === "number" ? value * 1000 : value
  return Option.getOrUndefined(Option.map(DateTime.make(input), DateTime.formatIsoDateUtc))
}

export const link = (href: string | null | undefined, label: string) =>
  href == null || href === "" ? esc(label) : `<a href="${esc(href)}">${esc(label)}</a>`

/** A link to another site, named after it. */
export const siteLink = (href: string | null | undefined) => href ? link(href, hostOf(href) ?? href) : undefined

export const facts = (...parts: ReadonlyArray<string | undefined | null | false>) => {
  const kept = parts.filter((part): part is string => typeof part === "string" && part !== "")
  return kept.length === 0 ? "" : `<p>${kept.join(" · ")}</p>`
}

export const postTitle = (author: string, text: string) => {
  const line = text.replace(/\s+/g, " ").trim()
  const short = line.length > 100 ? `${line.slice(0, 99).trimEnd()}…` : line
  return short === "" ? author : `${author}: ${short}`
}

export const withoutFrontMatter = (markdown: string) => markdown.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n/, "")

export interface Comment {
  readonly author: string
  readonly date?: string | undefined
  readonly url?: string | undefined
  readonly points?: number | undefined
  readonly html: string
  readonly replies?: ReadonlyArray<Comment>
}

const commentHtml = (comment: Comment): string =>
  `<blockquote>${
    facts(
      `<strong>${esc(comment.author)}</strong>`,
      comment.date === undefined ? undefined : link(comment.url, comment.date),
      count(comment.points, "point")
    )
  }${comment.html}${(comment.replies ?? []).map(commentHtml).join("")}</blockquote>`

export const commentsHtml = (comments: ReadonlyArray<Comment>, heading = "Comments") =>
  comments.length === 0 ? "" : `<h2>${esc(heading)}</h2>${comments.map(commentHtml).join("")}`

const topComments = 20

const repliesPerComment = 3

const replyDepth = 3

export const trimThread = (comments: ReadonlyArray<Comment>, depth = 0): ReadonlyArray<Comment> =>
  comments.slice(0, depth === 0 ? topComments : repliesPerComment).map((comment) => ({
    ...comment,
    replies: depth + 1 >= replyDepth ? [] : trimThread(comment.replies ?? [], depth + 1)
  }))

export const Oembed = Schema.Struct({
  title: opt(Schema.String),
  author_name: opt(Schema.String),
  author_url: opt(Schema.String),
  provider_name: opt(Schema.String),
  description: opt(Schema.String),
  thumbnail_url: opt(Schema.String),
  html: opt(Schema.String),
  duration: opt(Schema.Finite),
  upload_date: opt(Schema.String)
})
