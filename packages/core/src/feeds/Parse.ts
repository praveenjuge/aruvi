/**
 * Reads RSS 1.0, RSS 2.0 and Atom feeds well enough to find each entry's
 * link and title. Feeds are untrusted: nothing here runs or follows what it
 * reads, and anything odd is skipped.
 */

export interface FeedEntry {
  /** What names the entry across checks: its guid or id, else its link. */
  readonly key: string
  readonly url: string
  readonly title: string
}

export interface ParsedFeed {
  readonly title: string
  /** In the feed's order, which is newest first for nearly every feed. */
  readonly entries: ReadonlyArray<FeedEntry>
}

const MAX_ENTRIES = 200

const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " }

/** Turns XML text, with its CDATA and character references, into plain text. */
export const decodeText = (raw: string) =>
  raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, text: string) => text.replace(/&/g, "&amp;"))
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, ref: string) => {
      if (ref[0] !== "#") return named[ref.toLowerCase()] ?? whole
      const code = ref[1] === "x" || ref[1] === "X" ? Number.parseInt(ref.slice(2), 16) : Number.parseInt(ref.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ""
    })
    .replace(/\s+/g, " ")
    .trim()

const attr = (tag: string, name: string) => {
  const match = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag)
  return match === null ? undefined : decodeText(match[2] ?? match[3] ?? "")
}

/** The text of the first element with this name, such as `title` or `dc:title`. */
const child = (block: string, name: string) => {
  const match = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(block)
  return match === null ? undefined : decodeText(match[1]!)
}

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
  const links = block.match(/<link\b[^>]*>/gi) ?? []
  const page = links.find((tag) => {
    const rel = attr(tag, "rel")
    return rel === undefined || rel === "alternate"
  })
  return page === undefined ? undefined : attr(page, "href")
}

/** Leaves out nested blocks such as an Atom entry's `<source>`, so their titles don't stand in. */
const withoutSource = (block: string) => block.replace(/<source\b[\s\S]*?<\/source>/gi, "")

/** The feed in this text, or nothing when it isn't one. */
export const parseFeed = (xml: string, base: string): ParsedFeed | undefined => {
  const head = xml.slice(0, 4000)
  const atom = /<feed[\s>]/i.test(head)
  const rss = /<(rss|rdf:RDF|channel)[\s>]/i.test(head)
  if (!atom && !rss) return undefined
  const blocks = xml.match(atom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi) ?? []
  const firstBlock = blocks.length === 0 ? xml.length : xml.indexOf(blocks[0]!)
  const title = child(xml.slice(0, firstBlock), "title") ?? ""
  const entries: Array<FeedEntry> = []
  const seen = new Set<string>()
  for (const raw of blocks.slice(0, MAX_ENTRIES)) {
    const block = withoutSource(raw)
    const href = atom
      ? atomLink(block)
      : child(block, "link") || (() => {
        const guid = /<guid\b([^>]*)>([\s\S]*?)<\/guid>/i.exec(block)
        return guid !== null && attr(`<g ${guid[1]}>`, "isPermaLink") !== "false" ? decodeText(guid[2]!) : undefined
      })() || (() => {
        const about = /<item\b[^>]*>/i.exec(block)?.[0]
        return about === undefined ? undefined : attr(about, "rdf:about")
      })()
    const url = href === undefined || href === "" ? undefined : absolute(href, base)
    if (url === undefined) continue
    const key = (atom ? child(block, "id") : child(block, "guid")) || url
    if (seen.has(key)) continue
    seen.add(key)
    entries.push({ key: key.slice(0, 2000), url, title: (child(block, "title") ?? "").slice(0, 500) })
  }
  return { title: title.slice(0, 200), entries }
}

/** The feed a web page points to with `<link rel="alternate">`, if any. */
export const discoverFeed = (html: string, base: string) => {
  const head = html.slice(0, 200_000)
  for (const tag of head.match(/<link\b[^>]*>/gi) ?? []) {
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
