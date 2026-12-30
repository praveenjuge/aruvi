import type { AiJobs, AiUsage } from "@aruvi/api/domain/AiSettings"
import { Context } from "effect"

export interface Terms {
  readonly paid: boolean
  readonly ai: AiJobs | null
  readonly aiPausedUntil: number | null
  readonly aiLimit: number | null
  readonly filesLimit: number | null
  readonly day: number
  readonly rowsUpTo: number
}

export interface Report {
  readonly day: number
  readonly rows: number
  readonly databaseBytes: number
  readonly filesBytes: number
  readonly ai: ReadonlyArray<typeof AiUsage.Type>
  readonly aiUnits: number
  readonly aiPending: number
  readonly aiPausedUntil: number | null
}

/** What Cloudflare's free plan lets the whole account write in a day (UTC), without what's kept for people themselves. */
export const BACKGROUND_ROWS = 80_000
export const LIBRARY_ROWS = BACKGROUND_ROWS / 2

export class LibraryTerms extends Context.Service<LibraryTerms, { readonly current: () => Terms }>()("aruvi/LibraryTerms") {}

export const unknownTerms: Terms = { paid: false, ai: null, aiPausedUntil: null, aiLimit: null, filesLimit: null, day: 0, rowsUpTo: 0 }

export const rowsLeft = (terms: Terms, written: number, day: number) =>
  terms.paid ? Number.POSITIVE_INFINITY : (terms.day === day ? terms.rowsUpTo : terms.day === 0 ? 0 : LIBRARY_ROWS) - written
