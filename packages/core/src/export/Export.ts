import { Clock, Context, DateTime, Effect, Layer, Option, Schema, Stream } from "effect"
import { Tar } from "effect/encoding"
import { SqlClient } from "effect/sql"
import { decodeRows, inList } from "../Database.ts"
import { folderPaths, ItemState, ItemType } from "@aruvi/api/domain/Item"
import { FileStorage, StorageBackend } from "../files/FileStorage.ts"
import { extensionFor } from "../files/FileTypes.ts"
import { epub } from "./Epub.ts"

const NullableString = Schema.NullOr(Schema.String)

const ExportRow = Schema.Struct({
  seq: Schema.Finite,
  id: Schema.String,
  type: ItemType,
  url: NullableString,
  title: Schema.String,
  summary: NullableString,
  note: Schema.String,
  state: ItemState,
  read_later_at: Schema.NullOr(Schema.Finite),
  pinned_at: Schema.NullOr(Schema.Finite),
  folder_id: NullableString,
  created_at: Schema.Finite,
  updated_at: Schema.Finite,
  saved_at: Schema.Finite,
  markdown: NullableString,
  tags: NullableString,
  ai_tags: NullableString,
  highlights: NullableString,
  file_key: NullableString,
  file_backend: Schema.NullOr(StorageBackend),
  file_mime: NullableString,
  file_size: Schema.NullOr(Schema.Finite),
  file_name: NullableString,
  snapshot_key: NullableString,
  snapshot_backend: Schema.NullOr(StorageBackend),
  snapshot_size: Schema.NullOr(Schema.Finite)
})
type ExportRow = typeof ExportRow.Type

const decodeExportRows = decodeRows(ExportRow)
const decodeFolderRows = decodeRows(Schema.Struct({ id: Schema.String, name: Schema.String, parent_id: NullableString }))
const decodeLinkRows = decodeRows(Schema.Struct({
  url: Schema.String,
  title: Schema.String,
  folder_id: NullableString,
  saved_at: Schema.Finite,
  tags: NullableString,
  note: Schema.String
}))

/** A name that is safe on every file system, and still readable. */
export const safeName = (text: string, fallback = "Untitled") => {
  const cleaned = text
    .toWellFormed()
    .normalize("NFC")
    // oxlint-disable-next-line no-control-regex -- control characters are what this strips
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+/, "")
    .slice(0, 80)
    // The cut can split an emoji, or leave a dot or space at the end, which Windows refuses.
    .replace(/[\uD800-\uDBFF]$/, "")
    .replace(/[\s.]+$/, "")
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(cleaned) || cleaned === "" ? fallback : cleaned
}

/** YAML that any Markdown tool reads: every string quoted, so nothing is misread. */
const yamlString = (value: string) => JSON.stringify(value)
const yamlList = (values: ReadonlyArray<string>) => `[${values.map(yamlString).join(", ")}]`
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms))

/** How Markdown files carry an item's details: YAML frontmatter, or Logseq's `key:: value` lines. */
export type MarkdownStyle = "yaml" | "logseq"

/** A property value on one line, for Logseq. */
const flat = (value: string) => value.replace(/\s+/g, " ").trim()

const logseqProperties = (row: ExportRow, folder: string | null) => {
  const tags = [...(row.tags === null ? [] : row.tags.split("\u001f")), ...(row.ai_tags === null ? [] : row.ai_tags.split("\u001f"))]
  const lines = [
    `title:: ${flat(displayTitle(row))}`,
    `type:: ${row.type}`,
    row.url !== null && `url:: ${row.url}`,
    folder !== null && `folder:: ${flat(folder)}`,
    tags.length > 0 && `tags:: ${tags.map((tag) => `[[${flat(tag)}]]`).join(", ")}`,
    row.summary !== null && `summary:: ${flat(row.summary)}`,
    row.state === "archived" && "archived:: true",
    row.read_later_at !== null && "read-later:: true",
    row.pinned_at !== null && "pinned:: true",
    `saved:: ${iso(row.saved_at)}`,
    `aruvi-id:: ${row.id}`
  ].filter((line): line is string => typeof line === "string")
  return `${lines.join("\n")}\n`
}

const frontmatter = (row: ExportRow, folder: string | null, file: string | null, snapshot: string | null) => {
  const lines = [
    `title: ${yamlString(displayTitle(row))}`,
    `type: ${row.type}`,
    row.url !== null && `url: ${yamlString(row.url)}`,
    folder !== null && `folder: ${yamlString(folder)}`,
    `tags: ${yamlList(row.tags === null ? [] : row.tags.split("\u001f"))}`,
    row.ai_tags !== null && `ai_tags: ${yamlList(row.ai_tags.split("\u001f"))}`,
    row.summary !== null && `summary: ${yamlString(row.summary)}`,
    row.state === "archived" && "archived: true",
    row.read_later_at !== null && "read_later: true",
    row.pinned_at !== null && "pinned: true",
    file !== null && `file: ${yamlString(file)}`,
    snapshot !== null && `snapshot: ${yamlString(snapshot)}`,
    `saved: ${iso(row.saved_at)}`,
    `updated: ${iso(row.updated_at)}`,
    `aruvi_id: ${row.id}`
  ].filter((line): line is string => typeof line === "string")
  return `---\n${lines.join("\n")}\n---\n`
}

/** Highlights as quotes, each with its note under it. */
const highlightsMarkdown = (joined: string | null) =>
  joined === null ? "" : [
    "## Highlights",
    ...joined.split("\u001f").map((entry) => {
      const [quote = "", note = ""] = entry.split("\u001e")
      const quoted = quote.split("\n").map((line) => `> ${line}`).join("\n")
      return note.trim() === "" ? quoted : `${quoted}\n\n${note.trim()}`
    })
  ].join("\n\n")

/** One item as a Markdown file: its details, then its note, highlights and saved text. */
const markdownFile = (row: ExportRow, folder: string | null, style: MarkdownStyle, file: string | null = null, snapshot: string | null = null) => {
  const body = markdownBody(row)
  const head = style === "logseq" ? logseqProperties(row, folder) : frontmatter(row, folder, file, snapshot)
  return `${head}${body === "" ? "" : `\n${body}\n`}`
}

const markdownBody = (row: ExportRow) =>
  [
    row.note.trim(),
    highlightsMarkdown(row.highlights),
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

/** Gzips a byte stream with the runtime's CompressionStream. */
const gzip = <E, R>(input: Stream.Stream<Uint8Array, E, R>): Stream.Stream<Uint8Array, E, R> =>
  Stream.unwrap(Effect.sync(() => {
    const compressor = new CompressionStream("gzip")
    const writer = compressor.writable.getWriter()
    const feed = Stream.runForEach(input, (chunk) => Effect.promise(() => writer.write(chunk as Uint8Array<ArrayBuffer>))).pipe(
      Effect.andThen(Effect.promise(() => writer.close())),
      Effect.onError(() => Effect.sync(() => void writer.abort().catch(() => {})))
    )
    const output = Stream.orDie(Stream.fromReadableStream({ evaluate: () => compressor.readable, onError: (cause) => cause }))
    return Stream.merge(output, Stream.fromEffectDrain(feed))
  }))

const csvCell = (value: string) => /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
/** Cells that a spreadsheet would run as a formula start with a quote mark instead. */
const csvSafe = (value: string) => csvCell(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value)

/** What `aruvi sync` compares to know a file needs writing again. */
export interface SyncEntry {
  readonly id: string
  readonly version: string
}

/** One item for `aruvi sync`: where it goes, a name for it, and its whole file. */
export interface SyncFile {
  readonly id: string
  readonly version: string
  /** Its folder's path, top first; empty at the top level. */
  readonly folder: ReadonlyArray<string>
  /** A file name without `.md`, safe on every system. */
  readonly name: string
  readonly text: string
}

/** Up to how many items go in one e-book. */
export const EPUB_ITEMS = 100

/**
 * A person's whole library, outside Aruvi: Markdown files with frontmatter
 * next to the original images and PDFs, or a bookmarks file any browser imports.
 */
export class Exporter extends Context.Service<Exporter, {
  /** A .tar.gz of Markdown files and originals, streamed as it's read. Trash is left out. */
  readonly markdown: (userId: string) => Effect.Effect<Stream.Stream<Uint8Array>>
  /** Netscape bookmark HTML with folders, for importing links into a browser. */
  readonly bookmarks: (userId: string) => Effect.Effect<string>
  /** A .tar.gz of Markdown in a style other tools read, such as Logseq's. */
  readonly markdownStyled: (userId: string, style: MarkdownStyle) => Effect.Effect<Stream.Stream<Uint8Array>>
  /** Every item as one CSV row, which Notion and spreadsheets import. */
  readonly csv: (userId: string) => Effect.Effect<string>
  /** Read later, or one folder, as an e-book: newest first, up to `EPUB_ITEMS`. */
  readonly epub: (userId: string, folder: { readonly id: string; readonly path: string } | null) => Effect.Effect<Uint8Array>
  /** Each item outside the trash with a version that changes when its file would. */
  readonly syncIndex: (userId: string) => Effect.Effect<ReadonlyArray<SyncEntry>>
  /** These items' Markdown files. Ids that aren't the person's, or are in the trash, are left out. */
  readonly syncFiles: (userId: string, ids: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<SyncFile>>
}>()("aruvi/Exporter") {
  static readonly layer = Layer.effect(
    Exporter,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const storage = yield* FileStorage

      const folders = (userId: string) =>
        // Smart folders are saved searches with nothing filed in them, so they stay out of exports.
        sql`SELECT id, name, parent_id FROM folders WHERE user_id = ${userId} AND query IS NULL`.pipe(Effect.orDie, Effect.flatMap(decodeFolderRows))

      const page = (userId: string, afterSeq: number) =>
        sql`
          SELECT i.seq, i.id, i.type, i.url, i.title, i.summary, i.note, i.state, i.read_later_at, i.pinned_at, i.folder_id, i.created_at, i.updated_at, i.saved_at,
            c.markdown,
            (SELECT group_concat(t.name, char(31)) FROM item_tags it JOIN tags t ON t.id = it.tag_id
              WHERE it.item_id = i.id AND it.added_by = 'person') AS tags,
            (SELECT group_concat(t.name, char(31)) FROM item_tags it JOIN tags t ON t.id = it.tag_id
              WHERE it.item_id = i.id AND it.added_by = 'ai') AS ai_tags,
            (SELECT group_concat(h.quote || char(30) || h.note, char(31)) FROM
              (SELECT quote, note FROM highlights WHERE item_id = i.id ORDER BY created_at, id) h) AS highlights,
            f.storage_key AS file_key, f.backend AS file_backend, f.mime_type AS file_mime, f.size AS file_size, f.name AS file_name,
            s.storage_key AS snapshot_key, s.backend AS snapshot_backend, s.size AS snapshot_size
          FROM items i LEFT JOIN item_content c ON c.item_id = i.id
          LEFT JOIN files f ON f.item_id = i.id AND f.kind = 'original'
          LEFT JOIN files s ON s.item_id = i.id AND s.kind = 'snapshot'
          WHERE i.user_id = ${userId} AND i.state != 'trashed' AND i.seq > ${afterSeq}
          ORDER BY i.seq LIMIT ${pageSize}
        `.pipe(Effect.orDie, Effect.flatMap(decodeExportRows))

      const columns = sql`
          i.seq, i.id, i.type, i.url, i.title, i.summary, i.note, i.state, i.read_later_at, i.pinned_at, i.folder_id, i.created_at, i.updated_at, i.saved_at,
            c.markdown,
            (SELECT group_concat(t.name, char(31)) FROM item_tags it JOIN tags t ON t.id = it.tag_id
              WHERE it.item_id = i.id AND it.added_by = 'person') AS tags,
            (SELECT group_concat(t.name, char(31)) FROM item_tags it JOIN tags t ON t.id = it.tag_id
              WHERE it.item_id = i.id AND it.added_by = 'ai') AS ai_tags,
            (SELECT group_concat(h.quote || char(30) || h.note, char(31)) FROM
              (SELECT quote, note FROM highlights WHERE item_id = i.id ORDER BY created_at, id) h) AS highlights,
            NULL AS file_key, NULL AS file_backend, NULL AS file_mime, NULL AS file_size, NULL AS file_name,
            NULL AS snapshot_key, NULL AS snapshot_backend, NULL AS snapshot_size`

      /** A version for each item's file: it changes with the item, its text and its highlights. */
      const version = sql`i.updated_at || '.' || COALESCE(c.fetched_at, 0) || '.' ||
        (SELECT COUNT(*) || '.' || COALESCE(MAX(h.updated_at), 0) FROM highlights h WHERE h.item_id = i.id)`

      const syncIndex = (userId: string) =>
        sql<{ id: string; version: string }>`
          SELECT i.id, ${version} AS version FROM items i LEFT JOIN item_content c ON c.item_id = i.id
          WHERE i.user_id = ${userId} AND i.state != 'trashed' ORDER BY i.seq
        `.pipe(Effect.orDie, Effect.map((rows) => rows.map((row) => ({ id: row.id, version: String(row.version) }))))

      const syncFiles = (userId: string, ids: ReadonlyArray<string>) =>
        Effect.gen(function*() {
          if (ids.length === 0) return []
          const paths = folderPaths((yield* folders(userId)).map((row) => ({ id: row.id, name: row.name, parentId: row.parent_id })))
          const rows = yield* sql`
            SELECT ${columns}, ${version} AS version FROM items i LEFT JOIN item_content c ON c.item_id = i.id
            WHERE i.user_id = ${userId} AND i.state != 'trashed' AND ${inList(sql, "i.id", ids.slice(0, 500))}
          `.pipe(Effect.orDie)
          const decoded = yield* decodeExportRows(rows)
          return decoded.map((row, n): SyncFile => {
            const folder = row.folder_id === null ? [] : paths.get(row.folder_id) ?? []
            return {
              id: row.id,
              version: String((rows[n] as { version: unknown }).version),
              folder: folder.map((part) => safeName(part, "Folder")),
              name: safeName(displayTitle(row)),
              text: markdownFile(row, folder.length === 0 ? null : folder.join("/"), "yaml")
            }
          })
        })

      const csv = (userId: string) =>
        Effect.gen(function*() {
          const paths = folderPaths((yield* folders(userId)).map((row) => ({ id: row.id, name: row.name, parentId: row.parent_id })))
          const rows = yield* sql`
            SELECT ${columns} FROM items i LEFT JOIN item_content c ON c.item_id = i.id
            WHERE i.user_id = ${userId} AND i.state != 'trashed' ORDER BY i.saved_at DESC
          `.pipe(Effect.orDie, Effect.flatMap(decodeExportRows))
          const header = ["Title", "URL", "Type", "Tags", "Folder", "Note", "Summary", "Status", "Pinned", "Saved"]
          const lines = rows.map((row) => [
            displayTitle(row),
            row.url ?? "",
            row.type,
            [...(row.tags?.split("\u001f") ?? []), ...(row.ai_tags?.split("\u001f") ?? [])].join(", "),
            row.folder_id === null ? "" : (paths.get(row.folder_id) ?? []).join("/"),
            row.note,
            row.summary ?? "",
            row.state === "archived" ? "Archived" : row.read_later_at !== null ? "Read later" : "Library",
            row.pinned_at === null ? "No" : "Yes",
            iso(row.saved_at)
          ].map(csvSafe).join(","))
          // A byte order mark, so spreadsheet apps read it as UTF-8.
          return `\uFEFF${[header.join(","), ...lines].join("\r\n")}\r\n`
        })

      const epubOf = (userId: string, folder: { readonly id: string; readonly path: string } | null) =>
        Effect.gen(function*() {
          const rows = yield* sql`
            SELECT ${columns}, i.site_name FROM items i LEFT JOIN item_content c ON c.item_id = i.id
            WHERE i.user_id = ${userId} AND ${folder === null ? sql`i.state = 'active' AND i.read_later_at IS NOT NULL` : sql`i.state != 'trashed' AND i.folder_id = ${folder.id}`}
            ORDER BY ${folder === null ? sql`i.read_later_at DESC` : sql`i.saved_at DESC`} LIMIT ${EPUB_ITEMS}
          `.pipe(Effect.orDie)
          const decoded = yield* decodeExportRows(rows)
          const now = yield* Clock.currentTimeMillis
          return yield* epub({
            id: `urn:aruvi:${userId}:${folder === null ? "read-later" : folder.id}`,
            title: folder === null ? "Read later" : folder.path,
            at: new Date(now),
            chapters: decoded.map((row, n) => ({
              id: row.id,
              title: displayTitle(row),
              url: row.url,
              site: (rows[n] as { site_name?: string | null }).site_name ?? null,
              note: row.note,
              markdown: row.type === "note" ? "" : row.markdown ?? row.summary ?? "",
              highlights: row.highlights === null ? [] : row.highlights.split("\u001f").map((entry) => {
                const [quote = "", note = ""] = entry.split("\u001e")
                return { quote, note }
              })
            }))
          })
        })

      const markdown = (userId: string) => markdownStyled(userId, "yaml")

      const markdownStyled = (userId: string, style: MarkdownStyle) =>
        Effect.gen(function*() {
          const paths = folderPaths((yield* folders(userId)).map((row) => ({ id: row.id, name: row.name, parentId: row.parent_id })))
          const exportedAt = yield* Clock.currentTimeMillis
          const root = "aruvi"
          const readme = Tar.file(
            `${root}/README.md`,
            [
              "# Your Aruvi library",
              "",
              `Exported ${iso(exportedAt)}.`,
              "",
              "Each item is a Markdown file with its details in the frontmatter at the top. Folders are folders.",
              "Images, PDFs and snapshots of pages (.html) sit next to their Markdown file, named the same.",
              "Items in the trash aren't included.",
              ""
            ].join("\n"),
            { mtime: new Date(exportedAt) }
          )
          const used = new Set<string>()
          const unique = (dir: string, base: string, extension: string) => {
            let name = `${base}${extension}`
            for (let n = 2; used.has(`${dir}/${name}`.toLowerCase()); n++) name = `${base} (${n})${extension}`
            used.add(`${dir}/${name}`.toLowerCase())
            return name
          }
          const entriesFor = Effect.fnUntraced(function*(row: ExportRow) {
            const folder = row.folder_id === null ? undefined : paths.get(row.folder_id)
            // Logseq keeps every page in one folder; the folder is a property instead.
            const dir = style === "logseq"
              ? `${root}/pages`
              : [root, ...(folder ?? []).map((part) => safeName(part, "Folder"))].join("/")
            const markdownName = unique(dir, safeName(displayTitle(row)), ".md")
            const entries: Array<Tar.Entry> = []
            // A stored file sits next to the Markdown, named the same. One that's missing from storage is left out.
            const stored = Effect.fnUntraced(function*(key: string | null, backend: "disk" | "s3" | null, size: number | null, extension: string) {
              if (key === null || backend === null || size === null) return null
              const name = unique(dir, markdownName.slice(0, -3), extension)
              const stream = yield* storage.get(key, backend).pipe(Effect.option)
              if (stream._tag === "None") return null
              entries.push(Tar.fileStream(`${dir}/${name}`, size, Stream.orDie(stream.value), { mtime: new Date(row.saved_at) }))
              return name
            })
            const fileName = yield* stored(row.file_key, row.file_backend, row.file_size, `.${extensionFor(row.file_mime ?? "")}`)
            const snapshotName = yield* stored(row.snapshot_key, row.snapshot_backend, row.snapshot_size, ".html")
            entries.push(Tar.file(
              `${dir}/${markdownName}`,
              markdownFile(row, folder === undefined ? null : folder.join("/"), style, fileName, snapshotName),
              { mtime: new Date(row.updated_at) }
            ))
            return entries
          })
          const items = Stream.paginate(0, (after: number) =>
            page(userId, after).pipe(
              Effect.map((rows) => [rows, rows.length < pageSize ? Option.none() : Option.some(rows[rows.length - 1]!.seq)] as const)
            )
          ).pipe(Stream.mapEffect(entriesFor), Stream.flattenIterable)
          return Stream.concat(Stream.make(readme), items).pipe(
            Stream.pipeThroughChannel(Tar.encode()),
            Stream.orDie,
            gzip
          )
        })

      const bookmarks = (userId: string) =>
        Effect.gen(function*() {
          const rows = yield* folders(userId)
          const links = yield* sql`
            SELECT i.url, i.title, i.folder_id, i.saved_at, i.note,
              (SELECT group_concat(t.name, ',') FROM item_tags it JOIN tags t ON t.id = it.tag_id WHERE it.item_id = i.id) AS tags
            FROM items i WHERE i.user_id = ${userId} AND i.state != 'trashed' AND i.url IS NOT NULL
            ORDER BY i.saved_at
          `.pipe(Effect.orDie, Effect.flatMap(decodeLinkRows))
          const children = Map.groupBy(rows, (folder) => folder.parent_id)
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

      return Exporter.of({ markdown, markdownStyled, bookmarks, csv, epub: epubOf, syncIndex, syncFiles })
    })
  )
}
