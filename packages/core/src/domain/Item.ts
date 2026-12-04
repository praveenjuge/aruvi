import { Schema } from "effect"

export const ItemType = Schema.Literals(["link", "note", "image", "pdf"])
export type ItemType = typeof ItemType.Type

export const ItemState = Schema.Literals(["active", "archived", "trashed"])
export type ItemState = typeof ItemState.Type

export const ItemSource = Schema.Literals(["web", "rest", "mcp"])
export type ItemSource = typeof ItemSource.Type

export const FetchStatus = Schema.Literals(["pending", "ok", "failed", "skipped"])
export type FetchStatus = typeof FetchStatus.Type

/** Who added a tag to an item. Tags by AI show in their own section. */
export const TagOrigin = Schema.Literals(["person", "ai"])
export type TagOrigin = typeof TagOrigin.Type

export const ItemTag = Schema.Struct({ name: Schema.String, addedBy: TagOrigin })
export type ItemTag = typeof ItemTag.Type

export const ItemFile = Schema.Struct({
  id: Schema.String,
  mimeType: Schema.String,
  size: Schema.Number,
  name: Schema.NullOr(Schema.String)
})
export type ItemFile = typeof ItemFile.Type

export const Item = Schema.Struct({
  id: Schema.String,
  type: ItemType,
  url: Schema.NullOr(Schema.String),
  title: Schema.String,
  summary: Schema.NullOr(Schema.String),
  note: Schema.String,
  previewImageUrl: Schema.NullOr(Schema.String),
  faviconUrl: Schema.NullOr(Schema.String),
  siteName: Schema.NullOr(Schema.String),
  state: ItemState,
  trashedAt: Schema.NullOr(Schema.Number),
  folderId: Schema.NullOr(Schema.String),
  source: ItemSource,
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
  savedAt: Schema.Number,
  tags: Schema.Array(ItemTag),
  fetchStatus: FetchStatus,
  fetchError: Schema.NullOr(Schema.String),
  wordCount: Schema.NullOr(Schema.Number),
  file: Schema.NullOr(ItemFile)
})
export type Item = typeof Item.Type

/** One item with its extracted text, for the reader view and agents. */
export const ItemDetail = Schema.Struct({
  ...Item.fields,
  content: Schema.NullOr(Schema.String)
})
export type ItemDetail = typeof ItemDetail.Type

export const ItemPage = Schema.Struct({
  items: Schema.Array(Item),
  total: Schema.Number,
  nextOffset: Schema.NullOr(Schema.Number)
})
export type ItemPage = typeof ItemPage.Type

export const Folder = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  parentId: Schema.NullOr(Schema.String),
  itemCount: Schema.Number,
  createdAt: Schema.Number
})
export type Folder = typeof Folder.Type

export const TagSummary = Schema.Struct({
  name: Schema.String,
  /** Items where a person added this tag. */
  personCount: Schema.Number,
  /** Items where AI added this tag. */
  aiCount: Schema.Number
})
export type TagSummary = typeof TagSummary.Type

export const ActivityActor = Schema.Literals(["person", "agent", "system"])

export const ActivityEntry = Schema.Struct({
  id: Schema.String,
  actorKind: ActivityActor,
  clientName: Schema.NullOr(Schema.String),
  source: Schema.String,
  action: Schema.String,
  summary: Schema.String,
  reason: Schema.NullOr(Schema.String),
  itemIds: Schema.Array(Schema.String),
  canUndo: Schema.Boolean,
  undoneAt: Schema.NullOr(Schema.Number),
  createdAt: Schema.Number
})
export type ActivityEntry = typeof ActivityEntry.Type

/** What a change did, and the activity entry that can undo it. */
export const ChangeResult = Schema.Struct({
  activityId: Schema.NullOr(Schema.String),
  summary: Schema.String
})
export type ChangeResult = typeof ChangeResult.Type

/** A change pushed to every open tab and agent stream of the library's owner. */
export const LibraryEvent = Schema.Struct({
  kind: Schema.Literals(["items", "folders", "tags"]),
  ids: Schema.Array(Schema.String)
})
export type LibraryEvent = typeof LibraryEvent.Type
