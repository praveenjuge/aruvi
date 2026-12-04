import { Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { FileStorage } from "../files/FileStorage.ts"
import { extensionFor } from "../files/FileTypes.ts"
import { type TarEntry, tarGzip } from "./Tar.ts"

interface ExportRow {
  readonly id: string
  readonly type: "link" | "note" | "image" | "pdf"
  readonly url: string | null
  readonly title: string
  readonly summary: string | null
  readonly note: string
  readonly state: "active" | "archived" | "trashed"
  readonly folder_id: string | null
  readonly created_at: number
  readonly updated_at: number
  readonly saved_at: number
  readonly markdown: string | null
  readonly tags: string | null
  readonly ai_tags: string | null
  readonly file_key: string | null
  readonly file_backend: "disk" | "s3" | null
  readonly file_mime: string | null
  readonly file_size: number | null
  readonly file_name: string | null
}

/** A name that is safe on every file system, and still readable. */
export const safeName = (text: string, fallback = "Untitled") => {
  const cleaned = text
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 80)
    .trim()
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(cleaned) || cleaned === "" ? fallback : cleaned
}

/** YAML that any Markdown tool reads: every string quoted, so nothing is misread. */
const yamlString = (value: string) => JSON.stringify(value)
const yamlList = (values: ReadonlyArray<string>) => `[${values.map(yamlString).join(", ")}]`
const iso = (ms: number) => new Date(ms).toISOString()

const frontmatter = (row: ExportRow, folder: string | null, file: string | null) => {
  const lines = [
    `title: ${yamlString(displayTitle(row))}`,
    `type: ${row.type}`,
    row.url !== null && `url: ${yamlString(row.url)}`,
    folder !== null && `folder: ${yamlString(folder)}`,
    `tags: ${yamlList(row.tags === null ? [] : row.tags.split("\u001f"))}`,
    row.ai_tags !== null && `ai_tags: ${yamlList(row.ai_tags.split("\u001f"))}`,
    row.summary !== null && `summary: ${yamlString(row.summary)}`,
    row.state === "archived" && "archived: true",
    file !== null && `file: ${yamlString(file)}`,
    `saved: ${iso(row.saved_at)}`,
    `updated: ${iso(row.updated_at)}`,
    `aruvi_id: ${row.id}`
  ].filter((line): line is string => typeof line === "string")
  return `---\n${lines.join("\n")}\n---\n`
}

const markdownBody = (row: ExportRow) =>
  [
    row.note.trim(),
    row.type !== "note" && row.markdown !== null && row.markdown.trim() !== "" ? `## Saved content\n\n${row.markdown.trim()}` : ""
  ].filter((part) => part !== "").join("\n\n")

/** An item's title, or its address when a link hasn't been read yet. */
const displayTitle = (row: { title: string; url: string | null }) => {
  if (row.title.trim() !== "") return row.title
  if (row.url === null) return "Untitled"
  try {
    const url = new URL(row.url)
    return `${url.host}${url.pathname === "/" ? "" : url.pathname}`
  } catch {
    return row.url
  }
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const pageSize = 200

/**
 * A person's whole library, outside Aruvi: Markdown files with frontmatter
 * next to the original images and PDFs, or a bookmarks file any browser imports.
 */
export class Exporter extends Context.Service<Exporter, {
  /** A .tar.gz of Markdown files and originals, streamed as it's read. Trash is left out. */
  readonly markdown: (userId: string) => Effect.Effect<ReadableStream<Uint8Array>>
  /** Netscape bookmark HTML with folders, for importing links into a browser. */
  readonly bookmarks: (userId: string) => Effect.Effect<string>
}>()("aruvi/Exporter") {
  static readonly layer = Layer.effect(
    Exporter,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const storage = yield* FileStorage

      const folderPaths = (userId: string) =>
        Effect.gen(function*() {
          const rows = yield* sql<{ id: string; name: string; parent_id: string | null }>`
            SELECT id, name, parent_id FROM folders WHERE user_id = ${userId}
          `
          const byId = new Map(rows.map((row) => [row.id, row]))
          const paths = new Map<string, ReadonlyArray<string>>()
          const pathOf = (id: string, seen = new Set<string>()): ReadonlyArray<string> => {
            const known = paths.get(id)
            if (known !== undefined) return known
            const folder = byId.get(id)
            if (folder === undefined || seen.has(id)) return []
            seen.add(id)
            const path = [...(folder.parent_id === null ? [] : pathOf(folder.parent_id, seen)), folder.name]
            paths.set(id, path)
            return path
          }
          for (const row of rows) pathOf(row.id)
          return { paths, rows }
        }).pipe(Effect.orDie)

      const page = (userId: string, afterSeq: number) =>
        sql<ExportRow & { seq: number }>`
          SELECT i.seq, i.id, i.type, i.url, i.title, i.summary, i.note, i.state, i.folder_id, i.created_at, i.updated_at, i.saved_at,
            c.markdown,
            (SELECT group_concat(t.name, char(31)) FROM item_tags it JOIN tags t ON t.id = it.tag_id
              WHERE it.item_id = i.id AND it.added_by = 'person') AS tags,
            (SELECT group_concat(t.name, char(31)) FROM item_tags it JOIN tags t ON t.id = it.tag_id
              WHERE it.item_id = i.id AND it.added_by = 'ai') AS ai_tags,
            f.storage_key AS file_key, f.backend AS file_backend, f.mime_type AS file_mime, f.size AS file_size, f.name AS file_name
          FROM items i LEFT JOIN item_content c ON c.item_id = i.id LEFT JOIN files f ON f.item_id = i.id
          WHERE i.user_id = ${userId} AND i.state != 'trashed' AND i.seq > ${afterSeq}
          ORDER BY i.seq LIMIT ${pageSize}
        `.pipe(Effect.orDie)

      const markdown = (userId: string) =>
        Effect.gen(function*() {
          const context = yield* Effect.context<never>()
          const run = <A>(effect: Effect.Effect<A>) => Effect.runPromiseWith(context)(effect)
          const { paths } = yield* folderPaths(userId)
          const exportedAt = Date.now()
          async function* entries(): AsyncGenerator<TarEntry> {
            const root = "aruvi"
            yield {
              path: `${root}/README.md`,
              mtime: exportedAt,
              body: [
                "# Your Aruvi library",
                "",
                `Exported ${iso(exportedAt)}.`,
                "",
                "Each item is a Markdown file with its details in the frontmatter at the top. Folders are folders.",
                "Images and PDFs sit next to their Markdown file, named the same. Items in the trash aren't included.",
                ""
              ].join("\n")
            }
            const used = new Set<string>()
            const unique = (dir: string, base: string, extension: string) => {
              let name = `${base}${extension}`
              for (let n = 2; used.has(`${dir}/${name}`.toLowerCase()); n++) name = `${base} (${n})${extension}`
              used.add(`${dir}/${name}`.toLowerCase())
              return name
            }
            let after = 0
            while (true) {
              const rows = await run(page(userId, after))
              if (rows.length === 0) return
              after = rows[rows.length - 1]!.seq
              for (const row of rows) {
                const folder = row.folder_id === null ? undefined : paths.get(row.folder_id)
                const dir = [root, ...(folder ?? []).map((part) => safeName(part, "Folder"))].join("/")
                const base = safeName(displayTitle(row))
                const markdownName = unique(dir, base, ".md")
                const stem = markdownName.slice(0, -3)
                let fileName: string | null = null
                if (row.file_key !== null && row.file_backend !== null) {
                  fileName = unique(dir, stem, `.${extensionFor(row.file_mime ?? "")}`)
                  const blob = await run(storage.get(row.file_key, row.file_backend).pipe(Effect.option))
                  if (blob._tag === "Some") {
                    yield { path: `${dir}/${fileName}`, mtime: row.saved_at, body: blob.value, size: row.file_size ?? blob.value.size }
                  } else fileName = null
                }
                const body = markdownBody(row)
                yield {
                  path: `${dir}/${markdownName}`,
                  mtime: row.updated_at,
                  body: `${frontmatter(row, folder === undefined ? null : folder.join(" / "), fileName)}${body === "" ? "" : `\n${body}\n`}`
                }
              }
            }
          }
          return tarGzip(entries())
        })

      const bookmarks = (userId: string) =>
        Effect.gen(function*() {
          const { rows: folders } = yield* folderPaths(userId)
          const links = yield* sql<{ url: string; title: string; folder_id: string | null; saved_at: number; tags: string | null; note: string }>`
            SELECT i.url, i.title, i.folder_id, i.saved_at, i.note,
              (SELECT group_concat(t.name, ',') FROM item_tags it JOIN tags t ON t.id = it.tag_id WHERE it.item_id = i.id) AS tags
            FROM items i WHERE i.user_id = ${userId} AND i.state != 'trashed' AND i.url IS NOT NULL
            ORDER BY i.saved_at
          `.pipe(Effect.orDie)
          const children = Map.groupBy(folders, (folder) => folder.parent_id)
          const linksIn = Map.groupBy(links, (link) => link.folder_id)
          const lines: Array<string> = []
          const indent = (depth: number) => "    ".repeat(depth)
          const writeLinks = (folderId: string | null, depth: number) => {
            for (const link of linksIn.get(folderId) ?? []) {
              const attrs = [`HREF="${escapeHtml(link.url)}"`, `ADD_DATE="${Math.floor(link.saved_at / 1000)}"`]
              if (link.tags !== null) attrs.push(`TAGS="${escapeHtml(link.tags)}"`)
              lines.push(`${indent(depth)}<DT><A ${attrs.join(" ")}>${escapeHtml(displayTitle(link))}</A>`)
              if (link.note.trim() !== "") lines.push(`${indent(depth)}<DD>${escapeHtml(link.note.trim())}`)
            }
          }
          const writeFolder = (parentId: string | null, depth: number, seen: Set<string>) => {
            for (const folder of children.get(parentId) ?? []) {
              if (seen.has(folder.id)) continue
              seen.add(folder.id)
              lines.push(`${indent(depth)}<DT><H3>${escapeHtml(folder.name)}</H3>`)
              lines.push(`${indent(depth)}<DL><p>`)
              writeFolder(folder.id, depth + 1, seen)
              writeLinks(folder.id, depth + 1)
              lines.push(`${indent(depth)}</DL><p>`)
            }
          }
          writeFolder(null, 1, new Set())
          writeLinks(null, 1)
          return [
            "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
            "<!-- Exported from Aruvi. -->",
            `<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">`,
            "<TITLE>Bookmarks</TITLE>",
            "<H1>Bookmarks</H1>",
            "<DL><p>",
            ...lines,
            "</DL><p>",
            ""
          ].join("\n")
        })

      return Exporter.of({ markdown, bookmarks })
    })
  )
}
