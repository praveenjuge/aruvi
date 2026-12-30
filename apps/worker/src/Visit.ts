import type { Actor, User } from "@aruvi/api/domain/User"
import type { Terms } from "@aruvi/core/Terms"

/** Who a request comes from. */
export interface Visitor {
  readonly user: User
  readonly actor: Actor
  /** True for a browser session, whose changes are checked against cross-site requests. */
  readonly cookie: boolean
}

/** What the accounts found out about a request that's for a library. */
export interface Visit {
  /** Whose library it's for. */
  readonly library: string
  /** Nobody for a shared link, which anyone may open. */
  readonly visitor: Visitor | null
  readonly terms: Terms
}

/**
 * The header a visit travels in: on the accounts' answer, and from there on
 * the request the library gets. The Worker takes it off whatever a client
 * sends, and off nothing else, so the library can trust it.
 */
export const VISIT = "x-aruvi-visit"

/** What the accounts answer themselves. Everything else is for a library, once they've said whose. */
export const isForAccounts = (path: string) => /^\/(?:health|\.well-known|api\/auth|api\/v1\/(?:session|account|admin|openapi\.json))(?:\/|$)/.test(path)

export const writeVisit = (visit: Visit) => encodeURIComponent(JSON.stringify(visit))
export const readVisit = (header: string) => JSON.parse(decodeURIComponent(header)) as Visit
