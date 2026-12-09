import { Schema } from "effect"

export const ItemType = Schema.Literals(["link", "note", "image", "pdf"])
export type ItemType = typeof ItemType.Type

export const ItemState = Schema.Literals(["active", "archived", "trashed"])
export type ItemState = typeof ItemState.Type

/**
 * The order of a list: newest or oldest saved, by title, by site, or most
 * recently changed. Without one, searches rank the best matches first and
 * everything else lists newest first.
 */
export const ItemSort = Schema.Literals(["newest", "oldest", "title", "site", "updated"])
export type ItemSort = typeof ItemSort.Type

/** The most items one change can act on, and the most ids a search hands back to act on. */
export const MAX_IDS = 10000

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
  size: Schema.Finite,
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
  /** The page's own share image, as fetched. */
  previewImageUrl: Schema.NullOr(Schema.String),
  /** A cover chosen for a link, shown instead of `previewImageUrl`: a web address, or an uploaded image under `/api/v1/files/`. */
  coverUrl: Schema.NullOr(Schema.String),
  faviconUrl: Schema.NullOr(Schema.String),
  siteName: Schema.NullOr(Schema.String),
  state: ItemState,
  trashedAt: Schema.NullOr(Schema.Finite),
  /** When it went into the read later queue, or `null` when it isn't there. */
  readLaterAt: Schema.NullOr(Schema.Finite),
  /** When it was pinned, or `null` when it isn't. */
  pinnedAt: Schema.NullOr(Schema.Finite),
  /** When a reminder brings it back to Read later, or `null` when there's none. */
  remindAt: Schema.NullOr(Schema.Finite),
  folderId: Schema.NullOr(Schema.String),
  source: ItemSource,
  createdAt: Schema.Finite,
  updatedAt: Schema.Finite,
  savedAt: Schema.Finite,
  tags: Schema.Array(ItemTag),
  fetchStatus: FetchStatus,
  fetchError: Schema.NullOr(Schema.String),
  wordCount: Schema.NullOr(Schema.Finite),
  /** When a link was found broken (its page gone two checks in a row), or `null` while it works. `is:broken` finds these. */
  brokenAt: Schema.NullOr(Schema.Finite),
  file: Schema.NullOr(ItemFile)
})
export type Item = typeof Item.Type

/** Minutes to read a page of this many words, at about 230 words a minute. */
export const readingMinutes = (wordCount: number | null): number | null =>
  wordCount === null || wordCount <= 0 ? null : Math.max(1, Math.round(wordCount / 230))

/**
 * A link's page as it was when saved: one HTML file with its images and
 * styles inside and no scripts, read from `/api/v1/files/<fileId>`.
 */
export const ItemSnapshot = Schema.Struct({ fileId: Schema.String, size: Schema.Finite, savedAt: Schema.Finite })
export type ItemSnapshot = typeof ItemSnapshot.Type

/** One item with its extracted text, for the reader view and agents. */
/** A passage someone marked while reading, with their note on it. */
export const Highlight = Schema.Struct({
  id: Schema.String,
  itemId: Schema.String,
  /** The passage as it reads on the page. Page text is untrusted. */
  quote: Schema.String,
  /** A little of the text just before the passage, to find the right one when it shows up twice. */
  prefix: Schema.String,
  note: Schema.String,
  createdAt: Schema.Finite
})
export type Highlight = typeof Highlight.Type

/** Another item, as a link to it shows it. */
export const LinkedItem = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  type: ItemType,
  url: Schema.NullOr(Schema.String)
})
export type LinkedItem = typeof LinkedItem.Type

/** A link in a note: `[[Title]]` or a link to an item's page, and the item it found, if any. */
export const ItemLink = Schema.Struct({ label: Schema.String, item: Schema.NullOr(LinkedItem) })
export type ItemLink = typeof ItemLink.Type

export const ItemDetail = Schema.Struct({
  ...Item.fields,
  /** Passages marked in the page's text, in reading order as they were made. */
  highlights: Schema.Array(Highlight),
  /** The item's folder as a path such as `work/design`, or `null` at the top level. */
  folderPath: Schema.NullOr(Schema.String),
  content: Schema.NullOr(Schema.String),
  /** A saved copy of a link's page, or `null` when there is none. */
  snapshot: Schema.NullOr(ItemSnapshot),
  /** The Wayback Machine copy the text was read from, or `null` when it came from the page itself. */
  archiveUrl: Schema.NullOr(Schema.String),
  /** What the note links to, with `[[Title]]` or a link to an item's page. */
  links: Schema.Array(ItemLink),
  /** Items whose notes link here. */
  backlinks: Schema.Array(LinkedItem)
})
export type ItemDetail = typeof ItemDetail.Type

/** A highlight with the item it's from, for lists across the library. */
export const HighlightWithItem = Schema.Struct({
  ...Highlight.fields,
  item: Schema.Struct({ title: Schema.String, url: Schema.NullOr(Schema.String), type: ItemType })
})
export type HighlightWithItem = typeof HighlightWithItem.Type

export const HighlightPage = Schema.Struct({
  highlights: Schema.Array(HighlightWithItem),
  nextOffset: Schema.NullOr(Schema.Finite)
})
export type HighlightPage = typeof HighlightPage.Type

export const ItemPage = Schema.Struct({
  items: Schema.Array(Item),
  total: Schema.Finite,
  nextOffset: Schema.NullOr(Schema.Finite)
})
export type ItemPage = typeof ItemPage.Type

export const Folder = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  parentId: Schema.NullOr(Schema.String),
  /** A smart folder's saved search, such as `tag:design is:archived`. It shows every item that matches, and nothing can be filed in it. */
  query: Schema.NullOr(Schema.String),
  itemCount: Schema.Finite,
  createdAt: Schema.Finite
})
export type Folder = typeof Folder.Type

/** What a folder path needs from a folder. */
export interface FolderNode {
  readonly id: string
  readonly name: string
  readonly parentId: string | null
}

/** Each folder's names from the top level down, such as `["work", "design"]`. */
export const folderPaths = (folders: ReadonlyArray<FolderNode>): ReadonlyMap<string, ReadonlyArray<string>> => {
  const byId = new Map(folders.map((folder) => [folder.id, folder]))
  const paths = new Map<string, ReadonlyArray<string>>()
  const pathOf = (folder: FolderNode, seen: Set<string>): ReadonlyArray<string> => {
    const known = paths.get(folder.id)
    if (known !== undefined) return known
    seen.add(folder.id)
    const parent = folder.parentId === null || seen.has(folder.parentId) ? undefined : byId.get(folder.parentId)
    const path = [...(parent === undefined ? [] : pathOf(parent, seen)), folder.name]
    paths.set(folder.id, path)
    return path
  }
  for (const folder of folders) pathOf(folder, new Set())
  return paths
}

/** Splits a folder path such as `work/design` into its names. */
export const splitFolderPath = (path: string) => path.split("/").map((name) => name.trim()).filter((name) => name !== "")

/**
 * Finds a folder by its path, such as `work/design`. An exact match wins;
 * otherwise a match that ignores case, when only one folder fits.
 */
export const findFolderByPath = (folders: ReadonlyArray<FolderNode>, path: string): string | undefined => {
  const wanted = splitFolderPath(path).join("/")
  const paths = [...folderPaths(folders)].map(([id, names]) => [id, names.join("/")] as const)
  const exact = paths.find(([, candidate]) => candidate === wanted)
  if (exact !== undefined) return exact[0]
  const loose = paths.filter(([, candidate]) => candidate.toLowerCase() === wanted.toLowerCase())
  return loose.length === 1 ? loose[0]![0] : undefined
}

export const TagSummary = Schema.Struct({
  name: Schema.String,
  /** Items where a person added this tag. */
  personCount: Schema.Finite,
  /** Items where AI added this tag. */
  aiCount: Schema.Finite
})
export type TagSummary = typeof TagSummary.Type

/** Tags worth tidying: ones that look alike, and ones on a single item. */
export const TagCleanup = Schema.Struct({
  /** Groups of tags that look like the same tag, the most used first. */
  similar: Schema.Array(Schema.Array(TagSummary)),
  /** Tags on just one item, outside any group above. */
  rare: Schema.Array(TagSummary)
})
export type TagCleanup = typeof TagCleanup.Type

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
  canRedo: Schema.Boolean,
  undoneAt: Schema.NullOr(Schema.Finite),
  createdAt: Schema.Finite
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
