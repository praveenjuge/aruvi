import { Effect } from "effect"

/** Stands in for `core/extract/Pdf.ts`: the demo takes no files. */
// oxlint-disable-next-line effecttsgo/lazy-effect -- called like the module it stands in for
export const extractPdf = () => Effect.fail("The demo reads no PDFs." as const)
