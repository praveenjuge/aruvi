import type { Actor, User } from "@aruvi/api/domain/User"
import type { Terms } from "@aruvi/core/Terms"

export interface Visitor {
  readonly user: User
  readonly actor: Actor
  readonly cookie: boolean
}

export interface Visit {
  readonly library: string
  readonly visitor: Visitor | null
  readonly terms: Terms
  /** When the accounts began to answer, by their clock. */
  readonly at: number
}

/**
 * The header a visit travels in: on the accounts' answer, and from there on
 * the request the library gets. The Worker takes it off whatever a client
 * sends, and off nothing else, so the library can trust it.
 */
export const VISIT = "x-aruvi-visit"
/** On a visit the Worker remembered rather than asked about. The library refuses it if anyone signed out since. */
export const REMEMBERED = "x-aruvi-remembered"
/** On that refusal. */
export const ASK_AGAIN = "x-aruvi-ask-again"

export const isForAccounts = (path: string) => /^\/(?:health|\.well-known|api\/auth|api\/v1\/(?:session|account|admin|openapi\.json))(?:\/|$)/.test(path)

export const writeVisit = (visit: Visit) => encodeURIComponent(JSON.stringify(visit))
// oxlint-disable-next-line aruvi/outside-text-can-be-broken -- Only `writeVisit` writes it, so a broken one must stop the request.
export const readVisit = (header: string) => JSON.parse(decodeURIComponent(header)) as Visit
