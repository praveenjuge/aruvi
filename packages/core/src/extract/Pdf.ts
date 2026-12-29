import { Effect } from "effect"
import { extractText, getDocumentProxy, getMeta } from "unpdf"

export interface PdfText {
  readonly title: string | null
  readonly text: string
  readonly pages: number
}

/** Reads a PDF's text and title locally, so PDFs are searchable with AI off. The bytes are handed over, not copied, so they can't be used again. */
export const extractPdf = (bytes: Uint8Array) =>
  Effect.tryPromise(async (): Promise<PdfText> => {
    const pdf = await getDocumentProxy(bytes)
    const [{ text, totalPages }, meta] = await Promise.all([
      extractText(pdf, { mergePages: false }),
      getMeta(pdf).catch(() => undefined)
    ])
    const title = typeof meta?.info?.Title === "string" ? meta.info.Title.trim() : ""
    const pages = text.map((page) => page.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim())
    return { title: title === "" ? null : title.slice(0, 300), text: pages.filter((p) => p !== "").join("\n\n"), pages: totalPages }
  })
