import { Schema } from "effect"

const Amount = Schema.Int.check(Schema.isGreaterThan(0))

/** Who can register, and what each person may use. The admin sets one for everyone. */
export const Limits = Schema.Struct({
  /** Whether anyone who finds the address can register. */
  signup: Schema.Literals(["closed", "open"]),
  /** Anyone can register until there are this many accounts. */
  accountLimit: Amount.check(Schema.isLessThanOrEqualTo(10_000)),
  /** The room each person has for files and page snapshots, in bytes, or nothing without a limit. Links and notes always save. */
  filesLimit: Schema.NullOr(Amount),
  /** The AI each person can use in a day, in Cloudflare's own unit, or nothing without a limit. */
  aiLimit: Schema.NullOr(Amount)
})
export type Limits = typeof Limits.Type
