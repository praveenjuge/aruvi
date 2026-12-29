import { DateTime, Effect } from "effect"
import { Base64 } from "effect/encoding"
import { parseHTML } from "linkedom"
import type { FetchedPage, FetchFailed } from "../extract/SafeFetch.ts"

/** The largest snapshot Aruvi keeps, in bytes, with its images, styles and fonts inside. */
export const MAX_SNAPSHOT_SIZE = 10 * 1024 * 1024
/** The largest page, image, stylesheet or font a snapshot reads. */
export const MAX_ASSET_SIZE = 2 * 1024 * 1024
/** Images, stylesheets and fonts read for one snapshot, at most. */
const maxAssets = 150
/** How long a snapshot spends reading images, styles and fonts before keeping what it has. */
const assetTime = "90 seconds"

export type FetchAsset = (url: string, options: { readonly maxBytes: number; readonly accept: string }) => Effect.Effect<FetchedPage, FetchFailed>

/** Elements that run code, load other pages or pull in plugins. A snapshot has none. */
const removed = [
  "script",
  "noscript",
  "template",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "portal",
  "base",
  "meta[http-equiv]",
  "meta[charset]",
  "link:not([rel~='stylesheet' i])",
  "picture > source"
].join(", ")

const urlAttributes = ["href", "src", "action", "formaction", "xlink:href", "poster", "background"]

const serialize = (doc: Document) => `<!DOCTYPE html>${doc.documentElement.outerHTML}`

/** Keeps only absolute http(s) URLs, resolved against `base`. */
const absolute = (value: string, base: string) => {
  try {
    const url = new URL(value.trim(), base)
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : undefined
  } catch {
    return undefined
  }
}

const cssUrl = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi
const cssImport = /@import\s+(?:url\(\s*)?(['"]?)([^'")\s;]+)\1\s*\)?([^;]*);/gi

/** Points every `url()` in a stylesheet at an absolute address. */
const absoluteCss = (css: string, base: string) =>
  css.replace(cssUrl, (match, _quote: string, value: string) => {
    if (value.trim().startsWith("data:")) return match
    const url = absolute(value, base)
    return url === undefined ? "none" : `url("${url}")`
  })

/** Images and fonts. Anything else a stylesheet or image points at is left out. */
const inlinable = /^(?:image|font)\/|^application\/(?:x-)?font|^application\/(?:vnd\.ms-fontobject|octet-stream)$/

/** A media type that is safe to put in a `data:` URL, or undefined. */
const mediaType = (contentType: string) => {
  const type = contentType.split(";")[0]?.trim().toLowerCase() ?? ""
  return /^[a-z]+\/[\w.+-]+$/.test(type) ? type : undefined
}

/**
 * Turns a fetched page into one self-contained HTML file that still reads
 * after the site is gone: stylesheets, images and fonts are inlined as data
 * URLs, and scripts, frames, plugins and event handlers are removed. Page
 * content is untrusted, so the result is also served with a sandbox policy
 * that blocks scripts and any outside request. Assets that fail, or would
 * pass the size budget, are left out.
 */
export const archivePage = Effect.fnUntraced(function*(html: string, pageUrl: string, fetchAsset: FetchAsset) {
  // HTML may leave out its outermost tag, and then only the first element would be kept.
  const { document } = parseHTML(/<html[\s>]/i.test(html) ? html : `<!DOCTYPE html><html>${html.replace(/^\s*<!doctype[^>]*>/i, "")}</html>`)
  const doc = document as unknown as Document

  for (const element of doc.querySelectorAll(removed)) element.remove()
  for (const element of doc.querySelectorAll("*")) {
    // Attributes change as they are removed, so go through a copy.
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase()
      if (name.startsWith("on") || name === "srcset" || name === "integrity" || name === "nonce" || name === "ping") {
        element.removeAttribute(attribute.name)
      } else if (urlAttributes.includes(name)) {
        // Fragments stay, as do images already inside the page. Anything else becomes absolute, or goes.
        const value = attribute.value.trim()
        if (value.startsWith("#") || (name !== "href" && value.startsWith("data:image/"))) continue
        const url = absolute(value, pageUrl)
        if (url === undefined) element.removeAttribute(attribute.name)
        else element.setAttribute(attribute.name, url)
      }
    }
  }
  // Pages that load images with a script keep the real address in a data attribute.
  for (const image of doc.querySelectorAll("img[data-src]")) {
    const src = image.getAttribute("src") ?? ""
    const lazy = absolute(image.getAttribute("data-src") ?? "", pageUrl)
    if (lazy !== undefined && (src === "" || src.startsWith("data:"))) image.setAttribute("src", lazy)
    image.removeAttribute("data-src")
  }

  const read = (url: string, accept: string) =>
    fetchAsset(url, { maxBytes: MAX_ASSET_SIZE, accept }).pipe(Effect.option, Effect.map((page) => page._tag === "Some" ? page.value : undefined))

  // Stylesheets become <style> blocks, with their @imports read in place, two levels deep.
  const stylesheet = (url: string, depth: number): Effect.Effect<string> =>
    read(url, "text/css,*/*;q=0.1").pipe(
      Effect.flatMap((page) => {
        if (page === undefined || /html/i.test(page.contentType)) return Effect.succeed("")
        return inlineImports(absoluteCss(new TextDecoder().decode(page.body), page.url), page.url, depth)
      })
    )
  const inlineImports = (css: string, base: string, depth: number): Effect.Effect<string> => {
    const imports = [...css.matchAll(cssImport)]
    if (imports.length === 0) return Effect.succeed(css)
    return Effect.forEach(imports, (match) => {
      const url = absolute(match[2]!, base)
      const media = match[3]!.trim()
      return url === undefined || depth >= 2
        ? Effect.succeed("")
        : stylesheet(url, depth + 1).pipe(Effect.map((text) => media === "" ? text : `@media ${media} {\n${text}\n}`))
    }, { concurrency: 4 }).pipe(
      Effect.map((texts) => {
        let index = 0
        return css.replace(cssImport, () => texts[index++] ?? "")
      })
    )
  }

  for (const style of doc.querySelectorAll("style")) {
    style.textContent = yield* inlineImports(absoluteCss(style.textContent ?? "", pageUrl), pageUrl, 0)
  }
  const links = [...doc.querySelectorAll("link[rel~='stylesheet' i][href]")]
  const sheets = yield* Effect.forEach(links, (link) => stylesheet(link.getAttribute("href")!, 0), { concurrency: 4 })
  links.forEach((link, i) => {
    const style = doc.createElement("style")
    const media = link.getAttribute("media")
    if (media !== null) style.setAttribute("media", media)
    style.textContent = sheets[i]!
    link.replaceWith(style)
  })
  const styled = [...doc.querySelectorAll("[style]")]
  for (const element of styled) element.setAttribute("style", absoluteCss(element.getAttribute("style")!, pageUrl))

  // Every address an image, background or font comes from, in page order.
  const styles = [...doc.querySelectorAll("style")]
  const images = [...doc.querySelectorAll("img[src], input[type='image' i][src], video[poster]")]
  const wanted = new Set<string>()
  for (const image of images) {
    const src = image.getAttribute(image.tagName.toLowerCase() === "video" ? "poster" : "src")!
    if (!src.startsWith("data:")) wanted.add(src)
  }
  for (const text of [...styles.map((style) => style.textContent ?? ""), ...styled.map((element) => element.getAttribute("style")!)]) {
    for (const match of text.matchAll(cssUrl)) if (match[2]!.startsWith("http")) wanted.add(match[2]!)
  }

  // Inlined in page order until the budget runs out. The page's own text always fits.
  const inlined = new Map<string, string>()
  let budget = MAX_SNAPSHOT_SIZE - new TextEncoder().encode(serialize(doc)).byteLength
  yield* Effect.forEach([...wanted].slice(0, maxAssets), (url) =>
    read(url, "image/*,font/*,*/*;q=0.5").pipe(
      Effect.map((page) => {
        const type = page === undefined ? undefined : mediaType(page.contentType)
        if (page === undefined || type === undefined || !inlinable.test(type)) return
        const data = `data:${type};base64,${Base64.encode(page.body)}`
        if (data.length > budget) return
        budget -= data.length
        inlined.set(url, data)
      })
    ), { concurrency: 6, discard: true }).pipe(Effect.timeoutOption(assetTime))

  for (const image of images) {
    const attribute = image.tagName.toLowerCase() === "video" ? "poster" : "src"
    const data = inlined.get(image.getAttribute(attribute)!)
    if (data !== undefined) image.setAttribute(attribute, data)
  }
  const withData = (css: string) =>
    css.replace(cssUrl, (match, _quote: string, value: string) => {
      const data = inlined.get(value)
      return data === undefined ? match : `url("${data}")`
    })
  for (const style of styles) style.textContent = withData(style.textContent ?? "")
  for (const element of styled) element.setAttribute("style", withData(element.getAttribute("style")!))

  const head = doc.head ?? doc.documentElement
  const now = DateTime.formatIso(yield* DateTime.now)
  const charset = doc.createElement("meta")
  charset.setAttribute("charset", "utf-8")
  const referrer = doc.createElement("meta")
  referrer.setAttribute("name", "referrer")
  referrer.setAttribute("content", "no-referrer")
  head.prepend(charset, referrer, doc.createComment(` Saved by Aruvi from ${pageUrl.replace(/--/g, "%2D%2D")} on ${now} `))
  return new TextEncoder().encode(serialize(doc))
})
