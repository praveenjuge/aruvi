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
}

/**
 * The header a visit travels in: on the accounts' answer, and from there on
 * the request the library gets. The Worker takes it off whatever a client
 * sends, and off nothing else, so the library can trust it.
 */
export const VISIT = "x-aruvi-visit"

export const isForAccounts = (path: string) => /^\/(?:health|\.well-known|api\/auth|api\/v1\/(?:session|account|admin|openapi\.json))(?:\/|$)/.test(path)

export const writeVisit = (visit: Visit) => encodeURIComponent(JSON.stringify(visit))
// oxlint-disable-next-line aruvi/outside-text-can-be-broken -- Only `writeVisit` writes it, so a broken one must stop the request.
export const readVisit = (header: string) => JSON.parse(decodeURIComponent(header)) as Visit
