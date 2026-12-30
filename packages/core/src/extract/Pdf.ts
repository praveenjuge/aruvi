import { Effect, Schema } from "effect"
import { WorkersAi } from "../ai/WorkersAi.ts"

export interface PdfText {
  readonly title: string | null
  readonly text: string
}

export class PdfFailed extends Schema.TaggedError<PdfFailed>()("PdfFailed", {
  message: Schema.String,
  /** True when Cloudflare couldn't be asked, so trying again later might work. */
  retryable: Schema.Boolean
}) {}

/** Takes apart what Cloudflare makes of a PDF: its details, then each page under a heading. */
export const parsePdf = (markdown: string): PdfText => {
  const start = /^## Contents[ \t]*$/m.exec(markdown)
  const details = start === null ? "" : markdown.slice(0, start.index)
  const title = /^- Title=(.*)$/m.exec(details)?.[1]?.trim() ?? ""
  const text = (start === null ? markdown : markdown.slice(start.index + start[0].length))
    .replace(/^### Page \d+[ \t]*$/gm, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
  return { title: title === "" ? null : title.slice(0, 300), text }
}

/** Has Cloudflare read a PDF's text and title. No model runs, so it's free, and works with AI switched off. */
export const extractPdf = Effect.fn("extractPdf")(function*(bytes: Uint8Array) {
  const { binding } = yield* WorkersAi
  const read = yield* Effect.tryPromise({
    try: () => binding.toMarkdown({ name: "document.pdf", blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" }) }),
    catch: () => new PdfFailed({ message: "Cloudflare couldn't read the PDF just now.", retryable: true })
  })
  if (read.format === "error") return yield* new PdfFailed({ message: "The PDF couldn't be read.", retryable: false })
  return parsePdf(read.data)
})
