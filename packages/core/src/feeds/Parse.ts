import { oneLine } from "@aruvi/api/text"
import { partsBetween, replaceBetween } from "../extract/Scan.ts"

/**
 * Reads RSS 1.0, RSS 2.0 and Atom feeds well enough to find each entry's
 * link and title. Feeds are untrusted: nothing here runs or follows what it
 * reads, and anything odd is skipped.
 */

export interface FeedEntry {
  readonly key: string
  readonly url: string
  readonly title: string
}

export interface ParsedFeed {
  readonly title: string
  readonly entries: ReadonlyArray<FeedEntry>
}

const MAX_ENTRIES = 200

const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " }

export const decodeText = (raw: string) =>
  oneLine(replaceBetween(replaceBetween(raw, /<!\[CDATA\[/, /\]\]>/, ({ inner }) => inner.replace(/&/g, "&amp;")), /</, />/, () => "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, ref: string) => {
      if (ref[0] !== "#") return named[ref.toLowerCase()] ?? whole
      const code = ref[1] === "x" || ref[1] === "X" ? Number.parseInt(ref.slice(2), 16) : Number.parseInt(ref.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ""
    }))

const attr = (tag: string, name: string) => {
  const match = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag)
  return match === null ? undefined : decodeText(match[2] ?? match[3] ?? "")
}

/** The first element of that name: its attributes, and what's in it as text. */
const element = (block: string, name: string) => {
  for (const { inner } of partsBetween(block, new RegExp(`<${name}(?=[\\s>])`), new RegExp(`</${name}>`))) {
    const from = inner.indexOf(">")
    if (from !== -1) return { attributes: inner.slice(0, from), text: decodeText(inner.slice(from + 1)) }
  }
  return undefined
}

const child = (block: string, name: string) => element(block, name)?.text

const tagsOf = (text: string, name: string) => [...partsBetween(text, new RegExp(`<${name}\\b`), />/)].map(({ open, inner }) => `${open}${inner}>`)

const absolute = (href: string, base: string) => {
  try {
    const url = new URL(href, base)
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined
  } catch {
    return undefined
  }
}

/** An Atom entry's page: its `alternate` link, or a link with no `rel`. */
const atomLink = (block: string) => {
  const page = tagsOf(block, "link").find((tag) => {
    const rel = attr(tag, "rel")
    return rel === undefined || rel === "alternate"
  })
  return page === undefined ? undefined : attr(page, "href")
}

/** Leaves out nested blocks such as an Atom entry's `<source>`, so their titles don't stand in. */
const withoutSource = (block: string) => replaceBetween(block, /<source\b/, /<\/source>/, () => "")

export const parseFeed = (xml: string, base: string): ParsedFeed | undefined => {
  const head = xml.slice(0, 4000)
  const atom = /<feed[\s>]/i.test(head)
  const rss = /<(rss|rdf:RDF|channel)[\s>]/i.test(head)
  if (!atom && !rss) return undefined
  const blocks = atom ? partsBetween(xml, /<entry[\s>]/, /<\/entry>/) : partsBetween(xml, /<item[\s>]/, /<\/item>/)
  let title: string | undefined
  const entries: Array<FeedEntry> = []
  const seen = new Set<string>()
  let read = 0
  for (const { start, end } of blocks) {
    title ??= child(xml.slice(0, start), "title") ?? ""
    if (read++ === MAX_ENTRIES) break
    const block = withoutSource(xml.slice(start, end))
    const href = atom
      ? atomLink(block)
      : child(block, "link") || (() => {
        const guid = element(block, "guid")
        return guid !== undefined && attr(guid.attributes, "isPermaLink") !== "false" ? guid.text : undefined
      })() || (() => {
        const [item] = tagsOf(block, "item")
        return item === undefined ? undefined : attr(item, "rdf:about")
      })()
    const url = href === undefined || href === "" ? undefined : absolute(href, base)
    if (url === undefined) continue
    const key = (atom ? child(block, "id") : child(block, "guid")) || url
    if (seen.has(key)) continue
    seen.add(key)
    entries.push({ key: key.slice(0, 2000), url, title: (child(block, "title") ?? "").slice(0, 500) })
  }
  return { title: (title ?? child(xml, "title") ?? "").slice(0, 200), entries }
}

export const discoverFeed = (html: string, base: string) => {
  const head = html.slice(0, 200_000)
  for (const tag of tagsOf(head, "link")) {
    const rel = attr(tag, "rel")?.toLowerCase().split(/\s+/) ?? []
    const type = attr(tag, "type")?.toLowerCase() ?? ""
    const href = attr(tag, "href")
    if (!rel.includes("alternate") || href === undefined) continue
    if (type !== "application/rss+xml" && type !== "application/atom+xml") continue
    const url = absolute(href, base)
    if (url !== undefined) return url
  }
  return undefined
}
