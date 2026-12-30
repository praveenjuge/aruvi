import { Schema } from "effect"

const Used = Schema.Struct({ used: Schema.Finite, limit: Schema.Finite })

/** What everyone here together uses of the Cloudflare account today. */
export const Hosting = Schema.Struct({
  /** On Cloudflare's paid plan, which has no daily limits. The admin says so; Cloudflare doesn't. */
  paid: Schema.Boolean,
  /** When the daily limits start again. */
  resetsAt: Schema.Finite,
  /** In bytes, all databases together. Nothing limits them on the paid plan. */
  database: Schema.Struct({ used: Schema.Finite, limit: Schema.NullOr(Schema.Finite) }),
  /** In bytes. */
  files: Used,
  /** Changes written today. */
  writes: Used,
  /** Today's use of Workers AI in Cloudflare's own unit, worked out from the words read and written. */
  ai: Used,
  /** When the bucket last got a copy of the accounts. Each library is copied on its own. */
  backedUpAt: Schema.NullOr(Schema.Finite)
})
export type Hosting = typeof Hosting.Type
