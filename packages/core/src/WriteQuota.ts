import { Context } from "effect"

/**
 * How much more Aruvi may write to its database today. Cloudflare's free plan
 * allows 100,000 rows a day for the whole account, and past that nobody's
 * library can even open until midnight UTC. So background work and large imports stop early, and what's
 * left is kept for the things people do themselves.
 */
export class WriteQuota extends Context.Service<WriteQuota, {
  /** Rows that background work may still write today. */
  readonly left: () => number
  /** When the count starts again. */
  readonly resetsAt: () => number
}>()("aruvi/WriteQuota") {}
