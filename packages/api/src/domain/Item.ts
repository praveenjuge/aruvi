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

export const MAX_IDS = 10000

export const ItemSource = Schema.Literals(["web", "rest", "mcp"])
export type ItemSource = typeof ItemSource.Type

export const FetchStatus = Schema.Literals(["pending", "ok", "failed", "skipped"])
export type FetchStatus = typeof FetchStatus.Type

export const TagOrigin = Schema.Literals(["person", "ai"])
export type TagOrigin = typeof TagOrigin.Type

/** The id an app gives something before sending it, so sending it again after a lost answer doesn't save it twice. */
export const NewItemId = Schema.String.check(Schema.isUUID(7))

export const ItemTag = Schema.Struct({ name: Schema.String, addedBy: TagOrigin }).annotate({ identifier: "ItemTag" })
export type ItemTag = typeof ItemTag.Type

export const ItemFile = Schema.Struct({
  id: Schema.String,
  mimeType: Schema.String,
  size: Schema.Finite,
  name: Schema.NullOr(Schema.String)
}).annotate({ identifier: "ItemFile" })
export type ItemFile = typeof ItemFile.Type

export const Item = Schema.Struct({
  id: Schema.String,
  type: ItemType,
  url: Schema.NullOr(Schema.String),
  title: Schema.String,
  summary: Schema.NullOr(Schema.String),
  note: Schema.String,
  previewImageUrl: Schema.NullOr(Schema.String),
  /** A cover chosen for a link, shown instead of `previewImageUrl`: a web address, or an uploaded image under `/api/v1/files/`. */
  coverUrl: Schema.NullOr(Schema.String),
  faviconUrl: Schema.NullOr(Schema.String),
  siteName: Schema.NullOr(Schema.String),
  state: ItemState,
  trashedAt: Schema.NullOr(Schema.Finite),
  readLaterAt: Schema.NullOr(Schema.Finite),
  pinnedAt: Schema.NullOr(Schema.Finite),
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
}).annotate({ identifier: "Item" })
export type Item = typeof Item.Type

export const readingMinutes = (wordCount: number | null): number | null =>
  wordCount === null || wordCount <= 0 ? null : Math.max(1, Math.round(wordCount / 230))

/**
 * A link's page as it was when saved: one HTML file with its images and
 * styles inside and no scripts, read from `/api/v1/files/<fileId>`.
 */
export const ItemSnapshot = Schema.Struct({ fileId: Schema.String, size: Schema.Finite, savedAt: Schema.Finite }).annotate({ identifier: "ItemSnapshot" })
export type ItemSnapshot = typeof ItemSnapshot.Type

export const Highlight = Schema.Struct({
  id: Schema.String,
  itemId: Schema.String,
  /** The passage as it reads on the page. Page text is untrusted. */
  quote: Schema.String,
  /** A little of the text just before the passage, to find the right one when it shows up twice. */
  prefix: Schema.String,
  note: Schema.String,
  createdAt: Schema.Finite
}).annotate({ identifier: "Highlight" })
export type Highlight = typeof Highlight.Type

export const LinkedItem = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  type: ItemType,
  url: Schema.NullOr(Schema.String)
}).annotate({ identifier: "LinkedItem" })
export type LinkedItem = typeof LinkedItem.Type

export const ItemLink = Schema.Struct({ label: Schema.String, item: Schema.NullOr(LinkedItem) }).annotate({ identifier: "ItemLink" })
export type ItemLink = typeof ItemLink.Type

export const ItemDetail = Schema.Struct({
  ...Item.fields,
  highlights: Schema.Array(Highlight),
  folderPath: Schema.NullOr(Schema.String),
  content: Schema.NullOr(Schema.String),
  snapshot: Schema.NullOr(ItemSnapshot),
  /** The Wayback Machine copy the text was read from, or `null` when it came from the page itself. */
  archiveUrl: Schema.NullOr(Schema.String),
  links: Schema.Array(ItemLink),
  backlinks: Schema.Array(LinkedItem)
}).annotate({ identifier: "ItemDetail" })
export type ItemDetail = typeof ItemDetail.Type

export const HighlightWithItem = Schema.Struct({
  ...Highlight.fields,
  item: Schema.Struct({ title: Schema.String, url: Schema.NullOr(Schema.String), type: ItemType })
}).annotate({ identifier: "HighlightWithItem" })
export type HighlightWithItem = typeof HighlightWithItem.Type

export const HighlightPage = Schema.Struct({
  highlights: Schema.Array(HighlightWithItem),
  nextOffset: Schema.NullOr(Schema.Finite)
}).annotate({ identifier: "HighlightPage" })
export type HighlightPage = typeof HighlightPage.Type

export const ItemPage = Schema.Struct({
  items: Schema.Array(Item),
  total: Schema.Finite,
  nextOffset: Schema.NullOr(Schema.Finite)
}).annotate({ identifier: "ItemPage" })
export type ItemPage = typeof ItemPage.Type

export const Folder = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  parentId: Schema.NullOr(Schema.String),
  /** A smart folder's saved search, such as `tag:design is:archived`. It shows every item that matches, and nothing can be filed in it. */
  query: Schema.NullOr(Schema.String),
  itemCount: Schema.Finite,
  createdAt: Schema.Finite
}).annotate({ identifier: "Folder" })
export type Folder = typeof Folder.Type

export interface FolderNode {
  readonly id: string
  readonly name: string
  readonly parentId: string | null
}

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
  personCount: Schema.Finite,
  aiCount: Schema.Finite
}).annotate({ identifier: "TagSummary" })
export type TagSummary = typeof TagSummary.Type

export const TagCleanup = Schema.Struct({
  similar: Schema.Array(Schema.Array(TagSummary)),
  rare: Schema.Array(TagSummary)
}).annotate({ identifier: "TagCleanup" })
export type TagCleanup = typeof TagCleanup.Type

export const ActivityActor = Schema.Literals(["person", "agent", "system"])
export type ActivityActor = typeof ActivityActor.Type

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
}).annotate({ identifier: "ActivityEntry" })
export type ActivityEntry = typeof ActivityEntry.Type

export const ChangeResult = Schema.Struct({
  activityId: Schema.NullOr(Schema.String),
  summary: Schema.String
}).annotate({ identifier: "ChangeResult" })
export type ChangeResult = typeof ChangeResult.Type

export const LibraryEvent = Schema.Struct({
  kind: Schema.Literals(["items", "folders", "tags"]),
  ids: Schema.Array(Schema.String)
})
export type LibraryEvent = typeof LibraryEvent.Type
