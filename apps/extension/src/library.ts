import type { ChangeResult, Folder, Item, TagSummary } from "@aruvi/api/domain/Item"
import { type BookmarkNode, isWebPage } from "./browser.ts"
import { callApi } from "./connection.ts"
import { strings } from "./strings.ts"

export type { Item }

interface Page {
  readonly url: string
  readonly title?: string | undefined
  readonly html?: string | undefined
}

export interface SavedPage {
  readonly item: Item
  readonly merged: boolean
  readonly change: ChangeResult
}

export const savePage = async ({ url, title, html }: Page): Promise<SavedPage> => {
  if (!isWebPage(url)) throw new Error(strings.cantSave.hint)
  return callApi("POST", "/items/links", { url, title: title?.trim() || undefined, html })
}

/** Saves selected text as a note, quoted, with a link back to its page. */
export const saveSelection = (selection: string, { url, title }: Page): Promise<unknown> => {
  const name = title?.trim() || url
  const quote = selection.trim().split(/\r?\n/).map((line) => `> ${line}`).join("\n")
  const source = isWebPage(url) ? `\n\n[${name.replace(/[[\]]/g, "")}](${url})` : ""
  return callApi("POST", "/items/notes", { title: name, note: quote + source })
}

export interface ItemChanges {
  readonly folderId?: string | null
  readonly addTags?: ReadonlyArray<string>
  readonly removeTags?: ReadonlyArray<string>
  readonly note?: string
}

export const updateItem = async (id: string, changes: ItemChanges) =>
  (await callApi<{ readonly item: Item }>("PATCH", `/items/${encodeURIComponent(id)}`, changes)).item

export const undo = (activityId: string) => callApi("POST", `/activity/${encodeURIComponent(activityId)}/undo`)

export const listTags = async () => (await callApi<ReadonlyArray<TagSummary>>("GET", "/tags")).map((tag) => tag.name)

/** The folders an item can go in, each by its full path. Smart folders fill themselves, so they're left out. */
export const listFolders = async () => {
  const folders = await callApi<ReadonlyArray<Folder>>("GET", "/folders")
  const byId = new Map(folders.map((folder) => [folder.id, folder]))
  const pathOf = (folder: Folder): string => {
    const parent = folder.parentId === null ? undefined : byId.get(folder.parentId)
    return parent === undefined ? folder.name : `${pathOf(parent)} / ${folder.name}`
  }
  return folders.filter((folder) => folder.query === null)
    .map((folder) => ({ id: folder.id, path: pathOf(folder) }))
    .sort((a, b) => a.path.localeCompare(b.path))
}

const entities: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }
const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (char) => entities[char]!)

/** Bookmarks as the file every browser exports, which Aruvi knows how to import. */
const bookmarksFile = (nodes: ReadonlyArray<BookmarkNode>): string =>
  nodes.map(({ children, dateAdded, title, url }) => {
    if (url !== undefined) {
      const added = dateAdded === undefined ? "" : ` ADD_DATE="${Math.floor(dateAdded / 1000)}"`
      return isWebPage(url) ? `<DT><A HREF="${escapeHtml(url)}"${added}>${escapeHtml(title)}</A>\n` : ""
    }
    const inside = bookmarksFile(children ?? [])
    return title === "" ? inside : `<DT><H3>${escapeHtml(title)}</H3>\n<DL><p>\n${inside}</DL><p>\n`
  }).join("")

export const importBookmarks = async (tree: ReadonlyArray<BookmarkNode>) => {
  const links = bookmarksFile(tree)
  if (!links.includes("<A ")) throw new Error(strings.imports.none)
  const file = `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<TITLE>Bookmarks</TITLE>\n<DL><p>\n${links}</DL><p>\n`
  const form = new FormData()
  form.append("file", new Blob([file], { type: "text/html" }), "bookmarks.html")
  return (await callApi<{ readonly change: ChangeResult }>("POST", "/items/import", form)).change
}
