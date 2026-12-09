import { DateTime, Option, Schema, SchemaGetter, SchemaTransformation } from "effect"
import { siteKey } from "../urls.ts"
import { ItemState, ItemType } from "./Item.ts"

/**
 * Search accepts plain words or filters such as
 * `tag:design type:pdf folder:work before:2026-06 is:archived is:later is:pinned is:highlighted is:reminder is:broken site:example.com`.
 * A `-` in front, as in `-tag:design` or `-is:pinned`, leaves out what a filter matches,
 * and `is:untagged` and `is:unfiled` find items with no tags or no folder.
 * This parser is shared by the server and the web app's filter chips.
 */
export interface SearchFilters extends Matches {
  readonly words: ReadonlyArray<string>
  /** Saved before this time, in ms. */
  readonly before: number | undefined
  /** Saved at or after this time, in ms. */
  readonly after: number | undefined
  readonly state: "active" | "archived" | "trashed" | undefined
  /** What the `-` filters leave out: an item matching any one of them is out. */
  readonly not: Matches
}

/** The filters that can be turned around with `-`. */
export interface Matches {
  readonly tags: ReadonlyArray<string>
  readonly types: ReadonlyArray<ItemType>
  readonly folders: ReadonlyArray<string>
  readonly sites: ReadonlyArray<string>
  /** `is:later`: items in the read later queue. */
  readonly later: boolean
  /** `is:pinned`: pinned items. */
  readonly pinned: boolean
  /** `is:highlighted`: items with passages marked in them. */
  readonly highlighted: boolean
  /** `is:reminder`: items with a reminder set. */
  readonly reminder: boolean
  /** `is:broken`: links whose page seems to be gone. */
  readonly broken: boolean
  /** `is:untagged`: items with no tags. */
  readonly untagged: boolean
  /** `is:unfiled`: items in no folder. */
  readonly unfiled: boolean
}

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

/** Search only reads queries, so its schemas only decode. */
const decodeOnly = <T, E>(decode: SchemaGetter.Getter<T, E>) => ({ decode, encode: SchemaGetter.forbidden<E, T>(() => "Search filters only decode") })

const Lowercase = Schema.String.pipe(Schema.decodeTo(Schema.String, SchemaTransformation.toLowerCase()))
const Tag = Schema.NonEmptyString.pipe(Schema.decodeTo(Schema.String, SchemaTransformation.toLowerCase()))
/** A site as search compares it, so `youtu.be` and `www.youtube.com` are one site. */
const Site = Schema.NonEmptyString.pipe(Schema.decodeTo(Schema.String, decodeOnly(SchemaGetter.transform(siteKey))))
/** The start of a `before:` or `after:` period, in ms. */
const PeriodStart = Schema.String.pipe(Schema.decodeTo(
  Schema.Finite,
  decodeOnly(SchemaGetter.transformOptional((value: Option.Option<string>) =>
    Option.flatMapNullishOr(value, (v) => parseDatePeriod(v)?.start)
  ))
))
const Flag = Schema.Literals(["later", "pinned", "highlighted", "reminder", "broken", "untagged", "unfiled"])

/** One filter, from its key, its value and whether a `-` turns it around. Dates and states can't be turned around. */
const Filter = Schema.Union([
  Schema.Struct({ key: Schema.Literal("tag"), not: Schema.Boolean, value: Tag }),
  Schema.Struct({ key: Schema.Literal("type"), not: Schema.Boolean, value: Lowercase.pipe(Schema.decodeTo(ItemType, SchemaTransformation.passthrough({ strict: false }))) }),
  Schema.Struct({ key: Schema.Literal("folder"), not: Schema.Boolean, value: Schema.NonEmptyString }),
  Schema.Struct({ key: Schema.Literal("site"), not: Schema.Boolean, value: Site }),
  Schema.Struct({ key: Schema.Literal("before"), not: Schema.Literal(false), value: PeriodStart }),
  Schema.Struct({ key: Schema.Literal("after"), not: Schema.Literal(false), value: PeriodStart }),
  Schema.Struct({ key: Schema.Literals(["is", "in"]), not: Schema.Boolean, value: Lowercase.pipe(Schema.decodeTo(Flag, SchemaTransformation.passthrough({ strict: false }))) }),
  Schema.Struct({ key: Schema.Literals(["is", "in"]), not: Schema.Literal(false), value: Lowercase.pipe(Schema.decodeTo(ItemState, SchemaTransformation.passthrough({ strict: false }))) })
])

/** A token such as `-tag:"to read"` as a filter. Anything that isn't one is a word. */
const FilterToken = Schema.String.pipe(Schema.decodeTo(
  Filter,
  decodeOnly(SchemaGetter.transform((token: string) => {
    const match = /^(-?)([a-z]+):(.*)$/is.exec(token)
    // An unknown key fails to decode, which makes the token a word.
    return { key: match?.[2]?.toLowerCase() ?? "", not: match?.[1] === "-", value: unquote(match?.[3] ?? "").trim() } as typeof Filter.Encoded
  }))
))
const decodeFilter = Schema.decodeUnknownOption(FilterToken)

type Mutable<T> = { -readonly [K in keyof T]: T[K] extends ReadonlyArray<infer A> ? Array<A> : T[K] }
const noMatches = (): Mutable<Matches> => ({ tags: [], types: [], folders: [], sites: [], later: false, pinned: false, highlighted: false, reminder: false, broken: false, untagged: false, unfiled: false })

export const parseSearch = (query: string): SearchFilters => {
  const words: Array<string> = []
  const yes = noMatches()
  const no = noMatches()
  let before: number | undefined
  let after: number | undefined
  let state: SearchFilters["state"]

  for (const token of tokenize(query)) {
    const filter = decodeFilter(token)
    if (Option.isNone(filter)) {
      const word = unquote(token).trim()
      if (word !== "") words.push(token.startsWith('"') ? `"${word}"` : word)
      continue
    }
    const f = filter.value
    const into = f.not ? no : yes
    if (f.key === "tag") into.tags.push(f.value)
    else if (f.key === "type") into.types.push(f.value)
    else if (f.key === "folder") into.folders.push(f.value)
    else if (f.key === "site") into.sites.push(f.value)
    else if (f.key === "before") before = f.value
    else if (f.key === "after") after = f.value
    else if (f.value === "active" || f.value === "archived" || f.value === "trashed") state = f.value
    else into[f.value] = true
  }
  return { words, ...yes, before, after, state, not: no }
}

/** Adds or replaces one filter in a query string, for filter chips. */
export const setFilter = (query: string, key: string, value: string | undefined) => {
  const kept = tokenize(query).filter((token) => !token.toLowerCase().startsWith(`${key}:`))
  const formatted = value === undefined ? [] : [`${key}:${/\s/.test(value) ? `"${value}"` : value}`]
  return [...kept, ...formatted].join(" ")
}

/** Removes one filter token, such as `tag:design` or `-tag:design`. `site:` matches the way search does, so `site:youtu.be` removes the `youtube.com` chip. */
export const removeFilter = (query: string, key: string, value: string) =>
  tokenize(query)
    .filter((token) => {
      const site = key.replace(/^-/, "") === "site" && token.toLowerCase().startsWith(`${key}:`.toLowerCase())
      if (site) return siteKey(unquote(token.slice(key.length + 1)).trim()) !== siteKey(value)
      return token.toLowerCase() !== `${key}:${value}`.toLowerCase() && token.toLowerCase() !== `${key}:"${value}"`.toLowerCase()
    })
    .join(" ")

/** Adds a filter token unless it is already there. */
export const addFilter = (query: string, key: string, value: string) => {
  const token = `${key}:${/\s/.test(value) ? `"${value}"` : value}`
  return removeFilter(query, key, value).concat(query.trim() === "" ? token : ` ${token}`).trim()
}
