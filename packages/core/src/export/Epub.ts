import { Marked } from "marked"
import { Effect } from "effect"
import { zip } from "./Zip.ts"

/** One saved page or note, as a chapter. Its text is untrusted. */
export interface EpubChapter {
  readonly id: string
  readonly title: string
  readonly url: string | null
  readonly site: string | null
  readonly note: string
  readonly markdown: string
  readonly highlights: ReadonlyArray<{ readonly quote: string; readonly note: string }>
}

export interface EpubBook {
  /** A stable id, so a reader knows a new download is the same book. */
  readonly id: string
  readonly title: string
  readonly chapters: ReadonlyArray<EpubChapter>
  readonly at: Date
}

const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

/**
 * Markdown as XHTML an e-reader takes. Raw HTML in the text is dropped,
 * images become their description (a reader can't fetch them), and only web
 * links stay links.
 */
const markdown = new Marked({
  gfm: true,
  renderer: {
    html: () => "",
    image: ({ text }) => text === "" ? "" : `<span class="image">${escape(text)}</span>`,
    link({ href, tokens }) {
      const text = this.parser.parseInline(tokens)
      return /^https?:\/\//i.test(href) ? `<a href="${escape(href)}">${text}</a>` : text
    }
  }
})

/** marked writes HTML; XHTML needs void elements closed and only XML's own named entities. */
const toXhtml = (html: string) =>
  html
    .replace(/<(br|hr|img|col|wbr)(\s[^>]*?)?\s*\/?>/gi, (_, tag: string, attrs: string | undefined) => `<${tag}${attrs ?? ""} />`)
    .replace(/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/gi, "&amp;")
    // oxlint-disable-next-line no-control-regex -- characters XML doesn't allow at all
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")

const render = (text: string) => toXhtml(markdown.parse(text, { async: false }))

const page = (title: string, body: string) =>
  `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en">
<head><meta charset="utf-8" /><title>${escape(title)}</title><link rel="stylesheet" href="style.css" /></head>
<body>
${body}
</body>
</html>
`

const chapterBody = (chapter: EpubChapter) =>
  [
    `<h1>${escape(chapter.title)}</h1>`,
    chapter.url !== null && /^https?:\/\//i.test(chapter.url)
      ? `<p class="source"><a href="${escape(chapter.url)}">${escape(chapter.site ?? new URL(chapter.url).host)}</a></p>`
      : "",
    chapter.note.trim() === "" ? "" : `<div class="note">${render(chapter.note)}</div>`,
    chapter.highlights.length === 0 ? "" : [
      "<h2>Highlights</h2>",
      ...chapter.highlights.map((highlight) =>
        `<blockquote><p>${escape(highlight.quote)}</p>${highlight.note.trim() === "" ? "" : `<p class="note">${escape(highlight.note)}</p>`}</blockquote>`
      )
    ].join("\n"),
    render(chapter.markdown)
  ].filter((part) => part !== "").join("\n")

const style = `body { font-family: serif; line-height: 1.5; margin: 0 5%; }
h1 { font-size: 1.4em; line-height: 1.25; margin-bottom: 0.2em; }
.source { font-size: 0.85em; margin-top: 0; }
.note { font-style: italic; }
blockquote { margin: 1em 0; padding-left: 1em; border-left: 3px solid #999; }
pre { white-space: pre-wrap; font-size: 0.85em; }
.image { font-style: italic; }
`

/**
 * An EPUB 3 book, with the EPUB 2 table of contents older readers use.
 * Each saved item is one chapter, in the order given.
 */
export const epub = (book: EpubBook): Effect.Effect<Uint8Array> => {
  const modified = book.at.toISOString().replace(/\.\d+Z$/, "Z")
  const files = book.chapters.map((chapter, n) => ({ chapter, file: `c${String(n + 1).padStart(4, "0")}.xhtml` }))
  const nav = page(book.title, [
    `<nav epub:type="toc" id="toc"><h1>${escape(book.title)}</h1><ol>`,
    ...files.map(({ chapter, file }) => `<li><a href="${file}">${escape(chapter.title)}</a></li>`),
    "</ol></nav>"
  ].join("\n"))
  const ncx = `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="${escape(book.id)}" /></head>
<docTitle><text>${escape(book.title)}</text></docTitle>
<navMap>
${files.map(({ chapter, file }, n) => `<navPoint id="p${n + 1}" playOrder="${n + 1}"><navLabel><text>${escape(chapter.title)}</text></navLabel><content src="${file}" /></navPoint>`).join("\n")}
</navMap>
</ncx>
`
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="book-id">${escape(book.id)}</dc:identifier>
<dc:title>${escape(book.title)}</dc:title>
<dc:language>en</dc:language>
<dc:creator>Aruvi</dc:creator>
<meta property="dcterms:modified">${modified}</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml" />
<item id="style" href="style.css" media-type="text/css" />
${files.map(({ file }, n) => `<item id="c${n + 1}" href="${file}" media-type="application/xhtml+xml" />`).join("\n")}
</manifest>
<spine toc="ncx">
${files.map((_, n) => `<itemref idref="c${n + 1}" />`).join("\n")}
</spine>
</package>
`
  const entries: ReadonlyArray<{ readonly name: string; readonly data: string }> = [
    // The type comes first and stored, so a reader knows the file by its first bytes.
    { name: "mimetype", data: "application/epub+zip" },
    {
      name: "META-INF/container.xml",
      data: `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" /></rootfiles>
</container>
`
    },
    { name: "OEBPS/content.opf", data: opf },
    { name: "OEBPS/nav.xhtml", data: nav },
    { name: "OEBPS/toc.ncx", data: ncx },
    { name: "OEBPS/style.css", data: style },
    ...files.map(({ chapter, file }) => ({ name: `OEBPS/${file}`, data: page(chapter.title, chapterBody(chapter)) }))
  ]
  return Effect.sync(() => zip(entries, book.at))
}
