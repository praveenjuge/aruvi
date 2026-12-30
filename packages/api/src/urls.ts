import { Effect, Schema, SchemaIssue, SchemaTransformation } from "effect"

const trackingParams = new Set([
  "fbclid",
  "gclid",
  "gclsrc",
  "gbraid",
  "wbraid",
  "dclid",
  "msclkid",
  "ttclid",
  "twclid",
  "li_fat_id",
  "mc_cid",
  "mc_eid",
  "mkt_tok",
  "igshid",
  "ref_src",
  "ref_url",
  "_hsenc",
  "_hsmi",
  "_ga",
  "_gl",
  "yclid",
  "srsltid",
  "oly_anon_id",
  "oly_enc_id",
  "vero_id",
  "rb_clickid",
  "s_cid"
])

/** Sites whose share links add an `si` parameter that only tracks who shared it. */
const shareTrackingHosts = /(^|\.)(youtube\.com|youtu\.be|spotify\.com)$/

export interface NormalizedUrl {
  /** The URL to store and open. */
  readonly url: string
  /** The key two saves of the same page share, so the second merges into the first. */
  readonly key: string
}

/**
 * Cleans a URL someone saved: adds `https://` when it's missing, drops the
 * fragment and tracking parameters, and keeps only http and https.
 *
 * The key ignores what doesn't change the page: the scheme, `www.`, `m.` and
 * `mobile.`, a trailing slash and the order of query parameters. A
 * `youtu.be` link shares its key with the `youtube.com/watch` page.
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
  const shareTracked = shareTrackingHosts.test(url.hostname)
  for (const name of Array.from(url.searchParams.keys())) {
    const lower = name.toLowerCase()
    if (lower.startsWith("utm_") || trackingParams.has(lower) || (shareTracked && lower === "si")) url.searchParams.delete(name)
  }
  const host = siteKey(url.hostname)
  let path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : ""
  const params = new URLSearchParams(url.searchParams)
  if (/^(www\.)?(m\.|mobile\.)?youtu\.be$/i.test(url.hostname) && /^\/[\w-]+$/.test(path)) {
    params.set("v", path.slice(1))
    path = "/watch"
  }
  params.sort()
  const port = url.port === "" ? "" : `:${url.port}`
  const search = params.size > 0 ? `?${params.toString()}` : ""
  return { url: url.toString(), key: `${host}${port}${path}${search}` }
}

/**
 * A site as URL keys spell it, so `site:` filters match them: lowercase,
 * without `www.`, `m.` or `mobile.`, and `youtu.be` as `youtube.com`.
 */
export const siteKey = (hostname: string) => {
  const host = hostname.toLowerCase().replace(/^(www\.)?(m\.|mobile\.)?/, "")
  return host === "youtu.be" ? "youtube.com" : host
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

/** Text with its percent escapes read, or as it was when they're broken, as in "50% off". */
export const decodeEscapes = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** Where a stored image or PDF is served to its owner. */
export const fileUrl = (fileId: string) => `/api/v1/files/${encodeURIComponent(fileId)}`

/** An Aruvi's address as its origin. `aruvi.example.com` means HTTPS; `localhost:4100` means plain HTTP. */
export const InstanceUrl = Schema.String.pipe(Schema.decodeTo(
  Schema.String,
  SchemaTransformation.transformEffect({
    decode: (input, options) => {
      const host = input.replace(/^[a-z]+:\/\//i, "").split(/[/:]/)[0] ?? ""
      const withScheme = /^[a-z]+:\/\//i.test(input) ? input : `${isLoopback(host) ? "http" : "https"}://${input}`
      const url = URL.parse(withScheme)
      return url !== null && (url.protocol === "http:" || url.protocol === "https:")
        ? Effect.succeed(url.origin)
        : Effect.fail(new SchemaIssue.InvalidValue({ message: `${input} doesn't look like a web address.` }, input, options))
    },
    encode: Effect.succeed
  })
))

/**
 * Where the owner of the Aruvi at `hostname` changes its variables on Cloudflare. The address Cloudflare gives a Worker
 * starts with the Worker's name; from any other, it's the list of all their Workers.
 */
export const workerSettings = (hostname: string) => {
  const name = /^([a-z0-9-]+)\.[a-z0-9-]+\.workers\.dev$/i.exec(hostname)?.[1]
  return `https://dash.cloudflare.com/?to=/:account/${name === undefined ? "workers-and-pages" : `workers/services/view/${name}/production/settings`}`
}
