import { Context } from "effect"

/**
 * How much more Aruvi may write to its database today. Cloudflare's free plan
 * allows 100,000 rows a day, and past that the library can't even open until
 * midnight UTC. So background work and large imports stop early, and what's
 * left is kept for the things people do themselves.
 */
export interface WriteQuota {
  /** Rows that background work may still write today. */
  readonly left: () => number
  /** When the count starts again. */
  readonly resetsAt: () => number
}

/** Unlimited unless the Worker provides its own count, which some tests have no use for. */
export const WriteQuota = Context.Reference<WriteQuota>("aruvi/WriteQuota", {
  defaultValue: () => ({ left: () => Number.POSITIVE_INFINITY, resetsAt: () => 0 })
})
