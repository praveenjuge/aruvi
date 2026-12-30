import { Schema } from "effect"

const Used = Schema.Struct({ used: Schema.Finite, limit: Schema.Finite })

export const Hosting = Schema.Struct({
  /** On Cloudflare's paid plan, which has no daily limits. The admin says so; Cloudflare doesn't. */
  paid: Schema.Boolean,
  resetsAt: Schema.Finite,
  database: Schema.Struct({ used: Schema.Finite, limit: Schema.NullOr(Schema.Finite) }),
  files: Used,
  writes: Used,
  /** Today's use of Workers AI in Cloudflare's own unit, worked out from the words read and written. */
  ai: Used,
  backedUpAt: Schema.NullOr(Schema.Finite)
})
export type Hosting = typeof Hosting.Type
