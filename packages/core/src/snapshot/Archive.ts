import { DateTime, Effect } from "effect"
import { Base64 } from "effect/encoding"
import { parsePage } from "../extract/Html.ts"
import { cssImports, cssUrls, replaceCssUrls } from "../extract/Scan.ts"
import type { FetchedPage, FetchFailed } from "../extract/SafeFetch.ts"

export const MAX_SNAPSHOT_SIZE = 10 * 1024 * 1024
export const MAX_ASSET_SIZE = 2 * 1024 * 1024
const maxAssets = 150
const maxStylesheets = 60
const assetTime = "90 seconds"

export type FetchAsset = (url: string, options: { readonly maxBytes: number; readonly accept: string }) => Effect.Effect<FetchedPage, FetchFailed>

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

const absolute = (value: string, base: string) => {
  try {
    const url = new URL(value.trim(), base)
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : undefined
  } catch {
    return undefined
  }
}

const absoluteCss = (css: string, base: string) =>
  replaceCssUrls(css, (value) => {
    if (value.trim().startsWith("data:")) return undefined
    const url = absolute(value, base)
    return url === undefined ? "none" : `url("${url}")`
  })

/** A stylesheet that can't end its `<style>` and go on as markup. CSS reads `\3c ` as `<`. */
const contained = (css: string) => css.replace(/<!--|-->/g, "").replace(/<(?=[a-z/!?])/gi, "\\3c ")

const animations = new Set(["animate", "set", "animatemotion", "animatetransform", "animatecolor"])
/** An SVG can change a link or a handler after the page opens. */
const animatesCode = (element: Element) =>
  animations.has(element.tagName.toLowerCase().replace(/^.*:/, "")) &&
  Array.from(element.attributes).some(({ name, value }) => name.toLowerCase() === "attributename" && /href\s*$|^\s*on/i.test(value))

/** Goes along in the file, since an exported copy is opened without the headers Aruvi serves it with. */
const policy = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'"

const inlinable = /^(?:image|font)\/|^application\/(?:x-)?font|^application\/(?:vnd\.ms-fontobject|octet-stream)$/

const mediaType = (contentType: string) => {
  const type = contentType.split(";")[0]?.trim().toLowerCase() ?? ""
  return /^[a-z]+\/[\w.+-]+$/.test(type) ? type : undefined
}

/**
 * Turns a fetched page into one self-contained HTML file that still reads
 * after the site is gone: stylesheets, images and fonts are inlined as data
 * URLs, and scripts, frames, plugins and event handlers are removed. Page
 * content is untrusted, so the result also carries, and is served with, a
 * policy that blocks scripts and any outside request. Assets that fail, or would
 * pass the size budget, are left out.
 */
export const archivePage = Effect.fnUntraced(function*(html: string, pageUrl: string, fetchAsset: FetchAsset) {
  const doc = parsePage(html)

  for (const element of doc.querySelectorAll(removed)) element.remove()
  const comments = doc.createTreeWalker(doc, 128)
  const found: Array<Node> = []
  while (comments.nextNode()) found.push(comments.currentNode)
  // Browsers end a comment in more ways than the parser here does, and would read the rest as markup.
  for (const comment of found) comment.parentNode?.removeChild(comment)
  for (const element of doc.querySelectorAll("*")) {
    if (animatesCode(element)) {
      element.remove()
      continue
    }
    // Attributes change as they are removed, so go through a copy.
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase()
      if (name.startsWith("on") || name === "srcset" || name === "integrity" || name === "nonce" || name === "ping") {
        element.removeAttribute(attribute.name)
      } else if (urlAttributes.includes(name)) {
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

  let stylesheets = 0
  let cssBudget = MAX_SNAPSHOT_SIZE
  const stylesheet = (url: string, depth: number): Effect.Effect<string> =>
    Effect.suspend(() => stylesheets++ < maxStylesheets ? read(url, "text/css,*/*;q=0.1") : Effect.undefined).pipe(
      Effect.flatMap((page) => {
        if (page === undefined || /html/i.test(page.contentType)) return Effect.succeed("")
        cssBudget -= page.body.byteLength
        if (cssBudget < 0) return Effect.succeed("")
        return inlineImports(absoluteCss(new TextDecoder().decode(page.body), page.url), page.url, depth)
      })
    )
  const inlineImports = (css: string, base: string, depth: number): Effect.Effect<string> => {
    const imports = [...cssImports(css)]
    if (imports.length === 0) return Effect.succeed(css)
    return Effect.forEach(imports, ({ media, ...link }) => {
      const url = absolute(link.url, base)
      return url === undefined || depth >= 2
        ? Effect.succeed("")
        : stylesheet(url, depth + 1).pipe(Effect.map((text) => media === "" ? text : `@media ${media} {\n${text}\n}`))
    }, { concurrency: 4 }).pipe(
      Effect.map((texts) => {
        let at = 0
        const parts = imports.map(({ start, end }, i) => {
          const before = css.slice(at, start)
          at = end
          return before + texts[i]!
        })
        return parts.join("") + css.slice(at)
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

  const styles = [...doc.querySelectorAll("style")]
  const images = [...doc.querySelectorAll("img[src], input[type='image' i][src], video[poster]")]
  const wanted = new Map<string, number>()
  const want = (url: string) => void wanted.set(url, (wanted.get(url) ?? 0) + 1)
  for (const image of images) {
    const src = image.getAttribute(image.tagName.toLowerCase() === "video" ? "poster" : "src")!
    if (!src.startsWith("data:")) want(src)
  }
  for (const text of [...styles.map((style) => style.textContent ?? ""), ...styled.map((element) => element.getAttribute("style")!)]) {
    for (const { url } of cssUrls(text)) if (url.startsWith("http")) want(url)
  }

  const inlined = new Map<string, string>()
  let budget = MAX_SNAPSHOT_SIZE - new TextEncoder().encode(serialize(doc)).byteLength
  yield* Effect.forEach([...wanted].slice(0, maxAssets), ([url, times]) =>
    read(url, "image/*,font/*,*/*;q=0.5").pipe(
      Effect.map((page) => {
        const type = page === undefined ? undefined : mediaType(page.contentType)
        if (page === undefined || type === undefined || !inlinable.test(type)) return
        const data = `data:${type};base64,${Base64.encode(page.body)}`
        if (data.length * times > budget) return
        budget -= data.length * times
        inlined.set(url, data)
      })
    ), { concurrency: 6, discard: true }).pipe(Effect.timeoutOption(assetTime))

  for (const image of images) {
    const attribute = image.tagName.toLowerCase() === "video" ? "poster" : "src"
    const data = inlined.get(image.getAttribute(attribute)!)
    if (data !== undefined) image.setAttribute(attribute, data)
  }
  const withData = (css: string) =>
    replaceCssUrls(css, (url) => {
      const data = inlined.get(url)
      return data === undefined ? undefined : `url("${data}")`
    })
  for (const style of styles) style.textContent = contained(withData(style.textContent ?? ""))
  for (const element of styled) element.setAttribute("style", withData(element.getAttribute("style")!))

  const head = doc.head ?? doc.documentElement
  const now = DateTime.formatIso(yield* DateTime.now)
  const charset = doc.createElement("meta")
  charset.setAttribute("charset", "utf-8")
  const security = doc.createElement("meta")
  security.setAttribute("http-equiv", "Content-Security-Policy")
  security.setAttribute("content", policy)
  const referrer = doc.createElement("meta")
  referrer.setAttribute("name", "referrer")
  referrer.setAttribute("content", "no-referrer")
  head.prepend(charset, security, referrer, doc.createComment(` Saved by Aruvi from ${pageUrl.replace(/--/g, "%2D%2D")} on ${now} `))
  return new TextEncoder().encode(serialize(doc))
})
