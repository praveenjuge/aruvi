import { Schema } from "effect"

const Amount = Schema.Int.check(Schema.isGreaterThan(0))

/** Who can join, and what each person may use. The admin sets one for everyone. */
export const Limits = Schema.Struct({
  /** Only people the admin adds, or anyone who finds the address. */
  signup: Schema.Literals(["closed", "open"]),
  /** Anyone can join until there are this many accounts. The admin can always add someone. */
  accountLimit: Amount.check(Schema.isLessThanOrEqualTo(10_000)),
  /** The room each person has for files and page snapshots, in bytes, or nothing without a limit. Links and notes always save. */
  filesLimit: Schema.NullOr(Amount),
  /** The AI each person can use in a day, in Cloudflare's own unit, or nothing without a limit. */
  aiLimit: Schema.NullOr(Amount)
})
export type Limits = typeof Limits.Type
