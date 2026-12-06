import { DateTime } from "effect"
import { siteKey } from "../urls.ts"

/**
 * Search accepts plain words or filters such as
 * `tag:design type:pdf folder:work before:2026-06 is:archived is:later is:pinned site:example.com`.
 * This parser is shared by the server and the web app's filter chips.
 */
export interface SearchFilters {
  readonly words: ReadonlyArray<string>
  readonly tags: ReadonlyArray<string>
  readonly types: ReadonlyArray<"link" | "note" | "image" | "pdf">
  readonly folders: ReadonlyArray<string>
  readonly sites: ReadonlyArray<string>
  /** Saved before this time, in ms. */
  readonly before: number | undefined
  /** Saved at or after this time, in ms. */
  readonly after: number | undefined
  readonly state: "active" | "archived" | "trashed" | undefined
  /** `is:later`: only items in the read later queue. */
  readonly later: boolean
  /** `is:pinned`: only pinned items. */
  readonly pinned: boolean
}

const types = new Set(["link", "note", "image", "pdf"])
const states = new Set(["active", "archived", "trashed"])

/** Splits on spaces, keeping `"quoted phrases"` and `key:"quoted values"` together. */
const tokenize = (query: string) => query.match(/(?:[^\s"]+:)?"[^"]*"?|\S+/g) ?? []

const unquote = (value: string) => value.replace(/^"|"$/g, "")

/** `2026`, `2026-06` or `2026-06-15` as the start and end of that period, in UTC. */
export const parseDatePeriod = (value: string): { start: number; end: number } | undefined => {
  const match = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(value)
  if (match === null) return undefined
  const year = Number(match[1])
  const month = match[2] === undefined ? undefined : Number(match[2]) - 1
  const day = match[3] === undefined ? undefined : Number(match[3])
  if (month !== undefined && (month < 0 || month > 11)) return undefined
  const start = DateTime.makeUnsafe({ year, month: (month ?? 0) + 1, day: day ?? 1 })
  const end = DateTime.add(start, day !== undefined ? { days: 1 } : month !== undefined ? { months: 1 } : { years: 1 })
  return { start: DateTime.toEpochMillis(start), end: DateTime.toEpochMillis(end) }
}

export const parseSearch = (query: string): SearchFilters => {
  const words: Array<string> = []
  const tags: Array<string> = []
  const found: Array<"link" | "note" | "image" | "pdf"> = []
  const folders: Array<string> = []
  const sites: Array<string> = []
  let before: number | undefined
  let after: number | undefined
  let state: SearchFilters["state"]
  let later = false
  let pinned = false

  for (const token of tokenize(query)) {
    const colon = token.indexOf(":")
    const key = colon > 0 && !token.startsWith('"') ? token.slice(0, colon).toLowerCase() : ""
    const value = unquote(token.slice(colon + 1)).trim()
    if (key === "tag" && value !== "") tags.push(value.toLowerCase())
    else if (key === "type" && types.has(value.toLowerCase())) found.push(value.toLowerCase() as never)
    else if (key === "folder" && value !== "") folders.push(value)
    else if (key === "site" && value !== "") sites.push(siteKey(value))
    else if (key === "before" && parseDatePeriod(value)) before = parseDatePeriod(value)!.start
    else if (key === "after" && parseDatePeriod(value)) after = parseDatePeriod(value)!.start
    else if ((key === "is" || key === "in") && states.has(value.toLowerCase())) state = value.toLowerCase() as never
    else if ((key === "is" || key === "in") && value.toLowerCase() === "later") later = true
    else if ((key === "is" || key === "in") && value.toLowerCase() === "pinned") pinned = true
    else {
      const word = unquote(token).trim()
      if (word !== "") words.push(token.startsWith('"') ? `"${word}"` : word)
    }
  }
  return { words, tags, types: found, folders, sites, before, after, state, later, pinned }
}

/** Adds or replaces one filter in a query string, for filter chips. */
export const setFilter = (query: string, key: string, value: string | undefined) => {
  const kept = tokenize(query).filter((token) => !token.toLowerCase().startsWith(`${key}:`))
  const formatted = value === undefined ? [] : [`${key}:${/\s/.test(value) ? `"${value}"` : value}`]
  return [...kept, ...formatted].join(" ")
}

/** Removes one filter token, such as `tag:design`. `site:` matches the way search does, so `site:youtu.be` removes the `youtube.com` chip. */
export const removeFilter = (query: string, key: string, value: string) =>
  tokenize(query)
    .filter((token) => {
      if (key === "site" && token.toLowerCase().startsWith("site:")) return siteKey(unquote(token.slice(5)).trim()) !== siteKey(value)
      return token.toLowerCase() !== `${key}:${value}`.toLowerCase() && token.toLowerCase() !== `${key}:"${value}"`.toLowerCase()
    })
    .join(" ")

/** Adds a filter token unless it is already there. */
export const addFilter = (query: string, key: string, value: string) => {
  const token = `${key}:${/\s/.test(value) ? `"${value}"` : value}`
  return removeFilter(query, key, value).concat(query.trim() === "" ? token : ` ${token}`).trim()
}
