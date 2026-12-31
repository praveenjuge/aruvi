import { parseHTML } from "linkedom"

const parse = (html: string) => parseHTML(html).document as unknown as Document

/** A page as a site sent it. HTML may leave out its outermost tag, and then the parser would keep only the first element. */
export const parsePage = (html: string) =>
  parse(/<html[\s>]/i.test(html) ? html : `<!DOCTYPE html><html>${html.replace(/^\s*<!doctype[^>]*>/i, "")}</html>`)

/** A piece of a page. */
export const parsePiece = (html: string) => parse(`<!doctype html><html><head><title></title></head><body>${html}</body></html>`)
