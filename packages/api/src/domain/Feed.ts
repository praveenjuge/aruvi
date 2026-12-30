import { Schema } from "effect"

export const Feed = Schema.Struct({
  id: Schema.String,
  /** The feed's own address, found from a site's address when it was added. */
  url: Schema.String,
  title: Schema.String,
  folderId: Schema.NullOr(Schema.String),
  readLater: Schema.Boolean,
  saved: Schema.Finite,
  checkedAt: Schema.NullOr(Schema.Finite),
  lastError: Schema.NullOr(Schema.String),
  createdAt: Schema.Finite
})
export type Feed = typeof Feed.Type

export const FeedInput = Schema.Struct({
  url: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000)),
  folder: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(500)))),
  readLater: Schema.optional(Schema.Boolean)
})
export type FeedInput = typeof FeedInput.Type

export const FeedPatch = Schema.Struct({
  title: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200))),
  folder: FeedInput.fields.folder,
  readLater: Schema.optional(Schema.Boolean)
})
export type FeedPatch = typeof FeedPatch.Type

export const FeedCheck = Schema.Struct({
  feed: Feed,
  saved: Schema.Finite
})
export type FeedCheck = typeof FeedCheck.Type

export const ShareKind = Schema.Literals(["item", "folder", "tag"])
export type ShareKind = typeof ShareKind.Type

export const Share = Schema.Struct({
  id: Schema.String,
  kind: ShareKind,
  target: Schema.String,
  label: Schema.String,
  url: Schema.String,
  expiresAt: Schema.NullOr(Schema.Finite),
  createdAt: Schema.Finite,
  viewedAt: Schema.NullOr(Schema.Finite)
})
export type Share = typeof Share.Type

export const ShareInput = Schema.Struct({
  kind: ShareKind,
  target: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  days: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 365 })))
})
export type ShareInput = typeof ShareInput.Type
