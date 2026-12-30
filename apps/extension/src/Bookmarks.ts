import { escapeHtml } from "@aruvi/api/html"

export interface BookmarkNode {
  readonly title: string
  readonly url?: string
  readonly dateAdded?: number
  readonly children?: ReadonlyArray<BookmarkNode>
}

export const bookmarksFile = (roots: ReadonlyArray<BookmarkNode>): { readonly html: string; readonly links: number } => {
  let links = 0
  const lines: Array<string> = []
  const walk = (nodes: ReadonlyArray<BookmarkNode>, depth: number) => {
    const pad = "    ".repeat(depth)
    for (const node of nodes) {
      if (node.url !== undefined) {
        if (!/^https?:/i.test(node.url)) continue
        links++
        const added = node.dateAdded === undefined ? "" : ` ADD_DATE="${Math.floor(node.dateAdded / 1000)}"`
        lines.push(`${pad}<DT><A HREF="${escapeHtml(node.url)}"${added}>${escapeHtml(node.title)}</A>`)
      } else if (node.children !== undefined) {
        if (node.title === "") {
          walk(node.children, depth)
          continue
        }
        lines.push(`${pad}<DT><H3>${escapeHtml(node.title)}</H3>`, `${pad}<DL><p>`)
        walk(node.children, depth + 1)
        lines.push(`${pad}</DL><p>`)
      }
    }
  }
  walk(roots, 1)
  return { html: ["<!DOCTYPE NETSCAPE-Bookmark-file-1>", "<TITLE>Bookmarks</TITLE>", "<DL><p>", ...lines, "</DL><p>", ""].join("\n"), links }
}
