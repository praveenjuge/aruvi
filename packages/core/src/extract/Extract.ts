import { Defuddle } from "defuddle/node"
import { Effect } from "effect"
import { hostOf, siteKey } from "@aruvi/api/urls"
import { parsePage, parsePiece } from "./Html.ts"
import { replaceBetween } from "./Scan.ts"

export interface ExtractedPage {
  readonly title: string
  readonly markdown: string
  readonly wordCount: number
  readonly imageUrl: string | null
  readonly faviconUrl: string | null
  readonly siteName: string | null
}

export const decodeHtml = (body: Uint8Array, contentType: string) => {
  const fromHeader = /charset=["']?([\w-]+)/i.exec(contentType)?.[1]
  const head = new TextDecoder("latin1").decode(body.subarray(0, 2048))
  const fromMeta = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1]
  const charset = fromHeader ?? fromMeta ?? "utf-8"
  try {
    return new TextDecoder(charset as "utf-8").decode(body)
  } catch {
    return new TextDecoder("utf-8").decode(body)
  }
}

const webUrl = (value: string | undefined | null, base: string) => {
  if (value === undefined || value === null || value.trim() === "") return null
  try {
    const url = new URL(value.trim(), base)
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null
  } catch {
    return null
  }
}

const longestForwardWait = 5

/** Where a page sends every browser at once with `<meta http-equiv="refresh">`, for sites that can't answer with a redirect. */
export const forwardsTo = (html: string, url: string) => {
  // Parsing takes long on a large page, and very few have one.
  if (!/http-equiv\s*=\s*["']?refresh/i.test(html)) return null
  for (const element of parsePage(html).querySelectorAll("meta[http-equiv]")) {
    if (element.getAttribute("http-equiv")!.toLowerCase() !== "refresh" || element.closest("noscript") !== null) continue
    const [, seconds, address] = /^\s*([\d.]+)\s*[;,]\s*(?:url\s*=\s*)?["']?([^"']+)/i.exec(element.getAttribute("content") ?? "") ?? []
    const next = webUrl(address, url)
    if (next !== null && next !== url && Number(seconds) <= longestForwardWait) return next
  }
  return null
}

const cellText = (cell: Element) =>
  (cell.textContent ?? "").replace(/\s+/g, " ").replace(/\|/g, "\\|").trim()

const MAX_CELLS = 100_000

const tableToMarkdown = (html: string) => {
  const rows = [...parsePiece(html).querySelectorAll("tr")]
    .map((row) => [...row.querySelectorAll("th, td")].map(cellText))
    .filter((cells) => cells.some((cell) => cell !== ""))
  if (rows.length === 0) return ""
  const width = rows.reduce((most, cells) => Math.max(most, cells.length), 0)
  // One very wide row in a long table would otherwise make millions of empty cells.
  const pads = width * rows.length <= MAX_CELLS
  const pad = (cells: Array<string>) => pads ? [...cells, ...Array(width - cells.length).fill("")] : cells
  const line = (cells: Array<string>) => `| ${pad(cells).join(" | ")} |`
  return [line(rows[0]!), `| ${Array(width).fill("---").join(" | ")} |`, ...rows.slice(1).map(line)].join("\n")
}

/**
 * Defuddle keeps tables it can't express as HTML. Aruvi's markdown has no raw
 * HTML, so convert those tables and drop any other stray tags.
 */
export const tidyMarkdown = (markdown: string) =>
  replaceBetween(
    replaceBetween(markdown, /<table/, /<\/table>/, ({ open, inner }) => `\n\n${tableToMarkdown(`${open}${inner}</table>`)}\n\n`),
    /<\/?(?:div|span|section|figure|figcaption|sup|sub|small|u|font|center|br|hr|p)(?=\s|\/?>)/,
    />/,
    () => ""
  )
    .replace(/\n{3,}/g, "\n\n")
    .trim()

const meta = (document: Document, selectors: ReadonlyArray<string>) => {
  for (const selector of selectors) {
    const value = document.querySelector(selector)?.getAttribute("content")?.trim()
    if (value) return value
  }
  return undefined
}

export const isYoutubeVideo = (url: string) => {
  try {
    const parsed = new URL(url)
    if (siteKey(parsed.hostname) !== "youtube.com") return false
    if (parsed.hostname.toLowerCase() === "youtu.be") return parsed.pathname.length > 1
    return (parsed.pathname === "/watch" && parsed.searchParams.has("v")) || parsed.pathname.startsWith("/shorts/")
  } catch {
    return false
  }
}

/**
 * Reduces a page to clean markdown and the details a card needs. Images in the
 * text stay as links to the original site. Defuddle fetches nothing itself,
 * except a YouTube video's captions through `videoFetch` when one is given, so
 * the transcript is saved as the video's text.
 */
export const extractPage = (html: string, url: string, options?: { readonly videoFetch?: typeof globalThis.fetch }) =>
  Effect.tryPromise(async (): Promise<ExtractedPage> => {
    const doc = parsePage(html)
    const videoFetch = isYoutubeVideo(url) ? options?.videoFetch : undefined
    const result = await Defuddle(doc, url, {
      markdown: true,
      useAsync: videoFetch !== undefined,
      ...(videoFetch === undefined ? {} : { fetch: videoFetch })
    })
    const markdown = tidyMarkdown(result.content ?? "")
    const icon = doc.querySelector('link[rel~="icon"], link[rel="apple-touch-icon"]')?.getAttribute("href")
    return {
      title: (result.title || meta(doc, ['meta[property="og:title"]']) || doc.title || "").trim().slice(0, 500),
      markdown,
      wordCount: result.wordCount ?? markdown.split(/\s+/).filter(Boolean).length,
      imageUrl: webUrl(result.image || meta(doc, ['meta[property="og:image"]', 'meta[name="twitter:image"]']), url),
      faviconUrl: webUrl(result.favicon || icon || "/favicon.ico", url),
      siteName: (result.site || meta(doc, ['meta[property="og:site_name"]']) || hostOf(url) || "").slice(0, 200)
    }
  })
