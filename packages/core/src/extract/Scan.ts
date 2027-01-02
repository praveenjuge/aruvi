/**
 * Pages and feeds are written by strangers and can be megabytes long. A
 * pattern such as `<a>.*?</a>` starts over at each `<a>` and reads to the end
 * when none closes, so a hostile page could keep a library busy for hours.
 * These read a text once, and stop at the first part that never closes.
 */
export interface Part {
  readonly start: number
  readonly end: number
  /** What matched `open`. */
  readonly open: string
  readonly inner: string
}

export function* partsBetween(text: string, open: RegExp, close: RegExp): Generator<Part> {
  const opens = new RegExp(open, "gi")
  const closes = new RegExp(close, "gi")
  for (let from = opens.exec(text); from !== null; from = opens.exec(text)) {
    closes.lastIndex = opens.lastIndex
    const to = closes.exec(text)
    if (to === null) return
    yield { start: from.index, end: closes.lastIndex, open: from[0], inner: text.slice(opens.lastIndex, to.index) }
    opens.lastIndex = closes.lastIndex
  }
}

export const replaceBetween = (text: string, open: RegExp, close: RegExp, put: (part: Part) => string) => {
  let done = ""
  let at = 0
  for (const part of partsBetween(text, open, close)) {
    done += text.slice(at, part.start) + put(part)
    at = part.end
  }
  return done + text.slice(at)
}

/** Finds the next match from a place, for places that only move on, and looks again only once they pass the last one found. */
const nextOf = (text: string, pattern: RegExp) => {
  let found = -1
  return (from: number) => {
    if (found < from && found !== text.length) {
      pattern.lastIndex = from
      found = pattern.exec(text)?.index ?? text.length
    }
    return found
  }
}

export interface CssUrl {
  readonly start: number
  readonly end: number
  readonly url: string
}

/** Each `url(…)` in a stylesheet. */
export function* cssUrls(css: string): Generator<CssUrl> {
  const opens = /url\(\s*(['"]?)/gi
  const ends = nextOf(css, /['")]/g)
  for (let open = opens.exec(css); open !== null; open = opens.exec(css)) {
    const from = opens.lastIndex
    const to = ends(from)
    if (to === css.length) return
    const quote = open[1]!
    let end = to
    if (quote !== "") {
      if (css[to] !== quote) continue
      end++
      while (/\s/.test(css[end] ?? "")) end++
    }
    if (to === from || css[end] !== ")") continue
    yield { start: open.index, end: end + 1, url: css.slice(from, to) }
    opens.lastIndex = end + 1
  }
}

export const replaceCssUrls = (css: string, put: (url: string) => string | undefined) => {
  let done = ""
  let at = 0
  for (const { start, end, url } of cssUrls(css)) {
    done += css.slice(at, start) + (put(url) ?? css.slice(start, end))
    at = end
  }
  return done + css.slice(at)
}

export interface CssImport {
  readonly start: number
  readonly end: number
  readonly url: string
  readonly media: string
}

/** Each `@import` in a stylesheet. */
export function* cssImports(css: string): Generator<CssImport> {
  const opens = /@import\s/gi
  const ends = nextOf(css, /;/g)
  for (let open = opens.exec(css); open !== null; open = opens.exec(css)) {
    const end = ends(opens.lastIndex)
    if (end === css.length) return
    const parts = /^\s*(?:url\(\s*)?(['"]?)([^'")\s;]+)\1\s*\)?([^;]*)$/i.exec(css.slice(opens.lastIndex, end))
    if (parts === null) continue
    yield { start: open.index, end: end + 1, url: parts[2]!, media: parts[3]!.trim() }
    opens.lastIndex = end + 1
  }
}
