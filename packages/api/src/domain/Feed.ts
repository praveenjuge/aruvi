import { Schema } from "effect"

/** A feed a person follows. New entries are saved to the library as links. */
export const Feed = Schema.Struct({
  id: Schema.String,
  /** The feed's own address, found from a site's address when it was added. */
  url: Schema.String,
  title: Schema.String,
  /** Where new entries are filed, or `null` for the top level. */
  folderId: Schema.NullOr(Schema.String),
  /** New entries go to Read later. */
  readLater: Schema.Boolean,
  /** Entries saved from it so far. */
  saved: Schema.Finite,
  checkedAt: Schema.NullOr(Schema.Finite),
  /** Why the last check failed, or `null`. */
  lastError: Schema.NullOr(Schema.String),
  createdAt: Schema.Finite
})
export type Feed = typeof Feed.Type

export const FeedInput = Schema.Struct({
  /** A feed's address, or a site's address that links to its feed. */
  url: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000)),
  /** A folder id or a path such as `news/tech`. */
  folder: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(500)))),
  readLater: Schema.optional(Schema.Boolean)
})
export type FeedInput = typeof FeedInput.Type

/** A change to a feed. Parts left out stay as they are. */
export const FeedPatch = Schema.Struct({
  title: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200))),
  folder: FeedInput.fields.folder,
  readLater: Schema.optional(Schema.Boolean)
})
export type FeedPatch = typeof FeedPatch.Type

/** What checking a feed did. */
export const FeedCheck = Schema.Struct({
  feed: Feed,
  /** Entries saved now. */
  saved: Schema.Finite
})
export type FeedCheck = typeof FeedCheck.Type

export const ShareKind = Schema.Literals(["item", "folder", "tag"])
export type ShareKind = typeof ShareKind.Type

/**
 * A link anyone can open, without signing in, to see one item, a folder or
 * a tag. Folder and tag links have a feed too. Deleting it stops it working.
 */
export const Share = Schema.Struct({
  id: Schema.String,
  kind: ShareKind,
  /** The item or folder id, or the tag's name. */
  target: Schema.String,
  /** What it shows, such as the folder's name, for lists of links. */
  label: Schema.String,
  /** The address to hand out. */
  url: Schema.String,
  /** When it stops working, or `null` for never. */
  expiresAt: Schema.NullOr(Schema.Finite),
  createdAt: Schema.Finite,
  /** When someone last opened it, or `null`. */
  viewedAt: Schema.NullOr(Schema.Finite)
})
export type Share = typeof Share.Type

export const ShareInput = Schema.Struct({
  kind: ShareKind,
  target: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  /** Days until it stops working, or left out for never. */
  days: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 365 })))
})
export type ShareInput = typeof ShareInput.Type
