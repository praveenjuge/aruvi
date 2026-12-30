import { Schema } from "effect"

const Amount = Schema.Int.check(Schema.isGreaterThan(0))

export const Limits = Schema.Struct({
  signup: Schema.Literals(["closed", "open"]),
  /** The room each person has for files and page snapshots, in bytes, or nothing without a limit. Links and notes always save. */
  filesLimit: Schema.NullOr(Amount),
  /** The AI each person can use in a day, in Cloudflare's own unit, or nothing without a limit. */
  aiLimit: Schema.NullOr(Amount)
})
export type Limits = typeof Limits.Type
