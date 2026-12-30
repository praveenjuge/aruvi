import type { ExtractedPage } from "../../../../packages/core/src/extract/Extract.ts"
import { Effect } from "effect"

/**
 * Stands in for `core/extract/Extract.ts` in the demo. The code that reads
 * pages is most of the server's size, and a browser can't fetch other sites
 * anyway, so `Web.ts` answers with pages that are read already.
 */
export type { ExtractedPage }

export const writePage = (page: ExtractedPage) =>
  new Response(JSON.stringify(page), { headers: { "content-type": "text/html; charset=utf-8" } })

export const decodeHtml = (body: Uint8Array) => new TextDecoder().decode(body)

export const forwardsTo = (): string | null => null

export const extractPage = (html: string) =>
  Effect.try(() => JSON.parse(html) as ExtractedPage)
