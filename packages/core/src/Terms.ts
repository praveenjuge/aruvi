import type { AiJobs, AiUsage } from "@aruvi/api/domain/AiSettings"
import { Context } from "effect"

/**
 * What the accounts tell a library before it works: what the admin set for
 * everyone, and its share of what the Cloudflare account has left today. It
 * comes along with each request, and each time a library checks in.
 */
export interface Terms {
  readonly paid: boolean
  /** The AI jobs that run, or nothing while AI is off. */
  readonly ai: AiJobs | null
  /** When AI carries on, if anyone here ran into the end of the day's allowance. */
  readonly aiPausedUntil: number | null
  /** How much AI one person may use in a day, in Cloudflare's own unit, or nothing without a limit. */
  readonly aiLimit: number | null
  /** How much room one person's files may take, in bytes, or nothing without a limit. */
  readonly filesLimit: number | null
  /** The day `rowsUpTo` is for, in days since the epoch. */
  readonly day: number
  /** How many rows this library may have written by the end of that day before its background work stops. */
  readonly rowsUpTo: number
}

/** What a library tells the accounts it uses. */
export interface Report {
  readonly day: number
  /** Written on that day. */
  readonly rows: number
  readonly databaseBytes: number
  readonly filesBytes: number
  /** What AI did in the last 30 days. */
  readonly ai: ReadonlyArray<typeof AiUsage.Type>
  /** What it took of today's allowance, in Cloudflare's own unit. */
  readonly aiUnits: number
  /** Items waiting for AI. */
  readonly aiPending: number
  /** Until when AI rests, if this library ran into the end of the day's allowance. */
  readonly aiPausedUntil: number | null
}

/** What Cloudflare's free plan lets the whole account write in a day (UTC), without what's kept for people themselves. */
export const BACKGROUND_ROWS = 80_000
/** One library's part of that once there's more than one, so a large import doesn't stop everyone else's work. */
export const LIBRARY_ROWS = BACKGROUND_ROWS / 2

/** The terms the library works on, as last heard. */
export class LibraryTerms extends Context.Service<LibraryTerms, { readonly current: () => Terms }>()("aruvi/LibraryTerms") {}

/** What a library assumes until it has heard from the accounts. */
export const unknownTerms: Terms = { paid: false, ai: null, aiPausedUntil: null, aiLimit: null, filesLimit: null, day: 0, rowsUpTo: 0 }

/** How many more rows a library's background work may write today, after this many. */
export const rowsLeft = (terms: Terms, written: number, day: number) =>
  terms.paid ? Number.POSITIVE_INFINITY : (terms.day === day ? terms.rowsUpTo : terms.day === 0 ? 0 : LIBRARY_ROWS) - written
