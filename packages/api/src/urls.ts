const trackingParams = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "igshid",
  "ref_src",
  "_hsenc",
  "_hsmi",
  "yclid"
])

export interface NormalizedUrl {
  /** The URL to store and open. */
  readonly url: string
  /** The key two saves of the same page share, so the second merges into the first. */
  readonly key: string
}

/**
 * Cleans a URL someone saved: adds `https://` when it's missing, drops the
 * fragment and tracking parameters, and keeps only http and https.
 */
export const normalizeUrl = (input: string): NormalizedUrl | undefined => {
  const trimmed = input.trim()
  if (trimmed === "" || /\s/.test(trimmed)) return undefined
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    return undefined
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined
  if (!url.hostname.includes(".") && url.hostname !== "localhost" && !url.hostname.startsWith("[")) return undefined
  url.hash = ""
  url.username = ""
  url.password = ""
  for (const name of Array.from(url.searchParams.keys())) {
    if (name.toLowerCase().startsWith("utm_") || trackingParams.has(name.toLowerCase())) url.searchParams.delete(name)
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "")
  const port = url.port === "" ? "" : `:${url.port}`
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : ""
  const search = url.searchParams.size > 0 ? `?${url.searchParams.toString()}` : ""
  return { url: url.toString(), key: `${host}${port}${path}${search}` }
}

/** Whether a hostname, as `URL.hostname` gives it, is this machine. */
export const isLoopback = (hostname: string) => hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]"

/** Where a link goes: its host without `www.`, or `undefined` when it isn't a URL. */
export const hostOf = (url: string): string | undefined => {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return undefined
  }
}

/**
 * The first web address in some text, such as "Look at this https://example.com/a."
 * from a phone's share sheet. Punctuation that ends the sentence isn't part of it.
 */
export const findUrl = (text: string): string | undefined => {
  const trimmed = text.trim()
  if (looksLikeUrl(trimmed)) return trimmed
  const match = /https?:\/\/[^\s<>"']+/i.exec(trimmed)?.[0]
  return match?.replace(/[.,;:!?)\]}]+$/, "")
}

/** True when the whole text is one URL, as when someone pastes a link. */
export const looksLikeUrl = (text: string) => {
  const trimmed = text.trim()
  return /^https?:\/\/\S+$/i.test(trimmed) || /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(trimmed)
}
