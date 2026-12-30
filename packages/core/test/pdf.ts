import type { AiBinding } from "../src/ai/WorkersAi.ts"

/** A one-page PDF that says "Hogenakkal coracles". */
export const pdf = new TextEncoder().encode(`%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 52>>stream
BT /F1 18 Tf 20 50 Td (Hogenakkal coracles) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
6 0 obj<</Title(River notes)>>endobj
trailer<</Root 1 0 R/Info 6 0 R>>
%%EOF`)

/** Stands in for Cloudflare, which tests can't reach. Reads PDFs as simple as the one above, and answers in the same shape. */
export const toMarkdown: AiBinding["toMarkdown"] = async ({ name, blob }) => {
  const source = await blob.text()
  const words = /\(([^)]*)\) Tj/.exec(source)?.[1]
  if (words === undefined) return { format: "error", error: "Invalid PDF structure." }
  const title = /\/Title\(([^)]*)\)/.exec(source)?.[1]
  const details = ["PDFFormatVersion=1.4", ...(title === undefined ? [] : [`Title=${title}`])]
  return { format: "markdown", data: `# ${name}\n## Metadata\n${details.map((detail) => `- ${detail}\n`).join("")}\n\n## Contents\n### Page 1\n${words}\n\n` }
}
