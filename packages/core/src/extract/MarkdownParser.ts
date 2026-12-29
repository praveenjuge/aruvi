import { parseHTML } from "linkedom"

/** Formulas are read again as XML, which refuses a `<` inside an attribute. */
const escapeAttributes = (html: string) => html.replace(/="[^"]*"/g, (value) => value.replaceAll("<", "&lt;"))

/**
 * Turndown asks its parser package for this one function. The build points that
 * package here, so Markdown is written with the parser the rest of Aruvi uses.
 * @public
 */
export const createDocument = (html: string) => {
  const { document } = parseHTML(`<!doctype html><html><head></head><body>${html}</body></html>`)
  // Linkedom splits text at every entity, and Turndown escapes each piece as if it began a line.
  document.body.normalize()
  for (const math of document.querySelectorAll("math")) {
    const html = escapeAttributes(math.outerHTML)
    Object.defineProperty(math, "outerHTML", { value: html })
  }
  return document
}
