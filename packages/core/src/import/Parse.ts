import { DateTime, Option } from "effect"
export interface ImportEntry {
  readonly url: string
  readonly title: string
  readonly note: string
  readonly tags: ReadonlyArray<string>
  readonly folder: ReadonlyArray<string>
  readonly savedAt: number | undefined
  readonly archived: boolean
  readonly pinned: boolean
}

const namedEntities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " }

const decodeEntities = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (!code.startsWith("#")) return namedEntities[code.toLowerCase()] ?? match
    const n = /^#x/i.test(code) ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10)
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : match
  })

const oneLine = (text: string) => decodeEntities(text).replace(/\s+/g, " ").trim()

const parseTime = (value: string | undefined): number | undefined => {
  const trimmed = value?.trim() ?? ""
  if (trimmed === "") return undefined
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed)
    if (n <= 0) return undefined
    return Math.round(n > 1e14 ? n / 1000 : n > 1e11 ? n : n * 1000)
  }
  return DateTime.make(trimmed).pipe(Option.map(DateTime.toEpochMillis), Option.getOrUndefined)
}

const splitTags = (value: string | undefined): ReadonlyArray<string> => {
  const trimmed = value?.trim() ?? ""
  if (trimmed.startsWith("[")) {
    try {
      const list: unknown = JSON.parse(trimmed)
      if (Array.isArray(list)) return list.filter((tag): tag is string => typeof tag === "string")
    } catch {
      // Not JSON after all; split it like any other list.
    }
  }
  return trimmed.split(/[,|;]/).map((tag) => tag.trim()).filter((tag) => tag !== "")
}

const attributes = (source: string) => {
  const attrs = new Map<string, string>()
  for (const match of source.matchAll(/([a-z_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    attrs.set(match[1]!.toLowerCase(), decodeEntities(match[2] ?? match[3] ?? match[4] ?? ""))
  }
  return attrs
}

/**
 * Reads Netscape bookmark HTML, the format browsers, Pinboard, Raindrop and
 * Pocket export. Folders are `<H3>` headings, each followed by a `<DL>` list;
 * a `<DD>` after a link is its note.
 */
export const parseBookmarks = (html: string): Array<ImportEntry> => {
  const entries: Array<ImportEntry> = []
  const folders: Array<string | null> = []
  let heading: string | null = null
  let mode: "none" | "heading" | "link" | "note" = "none"
  let text = ""
  let link: Map<string, string> | undefined
  let afterLink = false

  const endNote = () => {
    const last = entries.at(-1)
    const note = decodeEntities(text).trim()
    if (afterLink && last !== undefined && note !== "") entries[entries.length - 1] = { ...last, note }
    mode = "none"
  }

  for (const match of html.matchAll(/<(\/?)([a-z][a-z0-9]*)([^>]*)>|([^<]+)/gi)) {
    if (match[4] !== undefined) {
      if (mode !== "none") text += match[4]
      continue
    }
    const closing = match[1] === "/"
    const tag = match[2]!.toLowerCase()
    if (mode === "note" && (tag === "dt" || tag === "dl" || tag === "dd")) endNote()
    if (tag === "h3") {
      if (!closing) {
        mode = "heading"
        text = ""
      } else if (mode === "heading") {
        heading = oneLine(text) || "Untitled folder"
        mode = "none"
        afterLink = false
      }
    } else if (tag === "dl") {
      if (closing) folders.pop()
      else folders.push(heading)
      heading = null
    } else if (tag === "a") {
      if (!closing) {
        link = attributes(match[3] ?? "")
        mode = "link"
        text = ""
      } else if (mode === "link" && link !== undefined) {
        const url = link.get("href")?.trim() ?? ""
        if (url !== "") {
          entries.push({
            url,
            title: oneLine(text),
            note: "",
            tags: splitTags(link.get("tags")),
            folder: folders.filter((name): name is string => name !== null),
            savedAt: parseTime(link.get("add_date") ?? link.get("time_added")),
            archived: false,
            pinned: false
          })
        }
        mode = "none"
        afterLink = url !== ""
        link = undefined
      }
    } else if (tag === "dd" && !closing) {
      mode = "note"
      text = ""
    }
  }
  if (mode === "note") endNote()
  return entries
}

const csvRows = (text: string): Array<Array<string>> => {
  const rows: Array<Array<string>> = []
  let row: Array<string> = []
  let field = ""
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!
    if (quoted) {
      if (char !== "\"") field += char
      else if (text[i + 1] === "\"") {
        field += "\""
        i++
      } else quoted = false
    } else if (char === "\"" && field === "") quoted = true
    else if (char === ",") {
      row.push(field)
      field = ""
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++
      row.push(field)
      rows.push(row)
      row = []
      field = ""
    } else field += char
  }
  if (field !== "" || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((fields) => fields.some((value) => value.trim() !== ""))
}

const csvColumns = {
  url: ["url", "link", "href", "address"],
  title: ["title", "name"],
  note: ["note", "notes", "description", "excerpt", "selection", "comment"],
  tags: ["tags", "tag", "labels"],
  folder: ["folder", "collection", "list", "category"],
  time: ["created", "created_at", "time_added", "timestamp", "date_added", "added", "saved", "date"],
  status: ["status", "state"],
  favorite: ["favorite", "favourite", "starred", "important"]
} as const

/** Folders that only mean read or unread in Pocket, Instapaper and Raindrop. */
const inboxFolders = new Set(["unread", "archive", "unsorted", "starred"])

export const parseCsv = (text: string): Array<ImportEntry> | undefined => {
  const [header, ...rows] = csvRows(text)
  if (header === undefined) return undefined
  const names = header.map((name) => name.trim().toLowerCase())
  const indexes = (wanted: ReadonlyArray<string>) =>
    wanted.map((name) => names.indexOf(name)).filter((index) => index !== -1)
  const urlColumns = indexes(csvColumns.url)
  if (urlColumns.length === 0) return undefined
  const columns = {
    title: indexes(csvColumns.title),
    note: indexes(csvColumns.note),
    tags: indexes(csvColumns.tags),
    folder: indexes(csvColumns.folder),
    time: indexes(csvColumns.time),
    status: indexes(csvColumns.status),
    favorite: indexes(csvColumns.favorite)
  }
  const pick = (row: ReadonlyArray<string>, at: ReadonlyArray<number>) =>
    at.map((index) => row[index]?.trim() ?? "").find((value) => value !== "")
  return rows.flatMap((row): Array<ImportEntry> => {
    const url = pick(row, urlColumns)
    if (url === undefined) return []
    const folder = pick(row, columns.folder) ?? ""
    const status = (pick(row, columns.status) ?? "").toLowerCase()
    return [{
      url,
      title: oneLine(pick(row, columns.title) ?? ""),
      note: pick(row, columns.note) ?? "",
      tags: splitTags(pick(row, columns.tags)),
      folder: inboxFolders.has(folder.toLowerCase()) ? [] : folder.split("/").map((name) => name.trim()).filter((name) => name !== ""),
      savedAt: parseTime(pick(row, columns.time)),
      archived: ["archive", "archived", "read"].includes(status) || folder.toLowerCase() === "archive",
      pinned: ["true", "yes", "1"].includes((pick(row, columns.favorite) ?? "").toLowerCase()) || folder.toLowerCase() === "starred"
    }]
  })
}

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value)
const text = (value: unknown) => typeof value === "string" ? value : typeof value === "number" ? String(value) : undefined
const first = (row: Json, keys: ReadonlyArray<string>) => keys.map((key) => text(row[key])?.trim()).find((value) => value !== undefined && value !== "")
const truthy = (value: unknown) => value === true || value === 1 || (typeof value === "string" && ["true", "yes", "1"].includes(value.toLowerCase()))

const jsonEntries = (data: unknown): ReadonlyArray<unknown> | undefined => {
  if (Array.isArray(data)) return data
  if (!isObject(data)) return undefined
  for (const key of ["bookmarks", "items", "links", "entries", "articles", "data", "results"]) {
    const found = jsonEntries(data[key])
    if (found !== undefined) return found
  }
  return undefined
}

const jsonTags = (value: unknown, spaced: boolean): ReadonlyArray<string> => {
  if (Array.isArray(value)) {
    return value.flatMap((tag) => {
      const name = isObject(tag) ? text(tag.name) ?? text(tag.label) : text(tag)
      return name === undefined || name.trim() === "" ? [] : [name.trim()]
    })
  }
  const list = text(value) ?? ""
  return spaced && !/[,|;]/.test(list) ? list.split(/\s+/).filter((tag) => tag !== "") : splitTags(list)
}

export const parseJson = (body: string): Array<ImportEntry> | undefined => {
  let data: unknown
  try {
    data = JSON.parse(body)
  } catch {
    return undefined
  }
  const list = jsonEntries(data)
  if (list === undefined) return undefined
  const entries = list.flatMap((row): Array<ImportEntry> => {
    if (!isObject(row)) return []
    const url = first(row, ["url", "href", "link", "original_url", "originalUrl", "given_url", "resolved_url"])
    if (url === undefined) return []
    // Pinboard calls the title `description` and the note `extended`.
    const pinboard = "href" in row && "extended" in row
    const state = (first(row, ["state", "status"]) ?? "").toLowerCase()
    const folder = first(row, ["folder", "collection", "list", "category"]) ?? ""
    return [{
      url,
      title: oneLine(first(row, pinboard ? ["description"] : ["title", "name"]) ?? ""),
      note: first(row, pinboard ? ["extended"] : ["note", "notes", "excerpt", "description", "comment"]) ?? "",
      tags: jsonTags(row.tags ?? row.labels ?? row.tag_names, pinboard),
      folder: inboxFolders.has(folder.toLowerCase()) ? [] : folder.split("/").map((name) => name.trim()).filter((name) => name !== ""),
      savedAt: parseTime(first(row, ["time", "created", "created_at", "createdAt", "savedAt", "saved_at", "date_added", "dateAdded", "time_added", "added"])),
      archived: truthy(row.is_archived) || truthy(row.archived) || ["archive", "archived", "read"].includes(state),
      pinned: truthy(row.is_starred) || truthy(row.starred) || truthy(row.favorite) || truthy(row.favourite) || truthy(row.pinned)
    }]
  })
  return entries.length === 0 && list.length > 0 ? undefined : entries
}

export const parseUrlList = (body: string): Array<ImportEntry> | undefined => {
  const lines = body.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("#"))
  const urls = lines.filter((line) => /^https?:\/\/\S+$/i.test(line))
  // Mostly addresses, so prose with a link in it isn't taken for a list.
  if (urls.length === 0 || urls.length < lines.length / 2) return undefined
  return urls.map((url) => ({ url, title: "", note: "", tags: [], folder: [], savedAt: undefined, archived: false, pinned: false }))
}

export const parseImport = (text: string): Array<ImportEntry> | undefined => {
  const body = text.replace(/^\uFEFF/, "")
  if (/<!DOCTYPE\s+NETSCAPE-Bookmark-file/i.test(body) || /<dl[\s>]/i.test(body)) return parseBookmarks(body)
  if (/^\s*[[{]/.test(body)) return parseJson(body)
  return parseCsv(body) ?? parseUrlList(body)
}
