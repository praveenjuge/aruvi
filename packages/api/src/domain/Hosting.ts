import { Schema } from "effect"

const Used = Schema.Struct({ used: Schema.Finite, limit: Schema.Finite })

/** What this Aruvi uses of its Cloudflare account today, and how far back it can go. */
export const Hosting = Schema.Struct({
  /** On Cloudflare's paid plan, which has no daily limits. The admin says so; Cloudflare doesn't. */
  paid: Schema.Boolean,
  /** When the daily limits start again. */
  resetsAt: Schema.Finite,
  /** In bytes. */
  database: Used,
  /** In bytes. */
  files: Used,
  /** Changes written to the database today. */
  writes: Used,
  /** Today's use of Workers AI in Cloudflare's own unit, worked out from the words read and written. */
  ai: Used,
  /** When the bucket last got a copy of the database. */
  backedUpAt: Schema.NullOr(Schema.Finite),
  restore: Schema.Struct({
    /** The earliest time to go back to. */
    from: Schema.Finite,
    /** When Aruvi was updated, and from which version. */
    updates: Schema.Array(Schema.Struct({ at: Schema.Finite, version: Schema.String })),
    /** When Aruvi last went back, which can be undone. */
    wentBackAt: Schema.NullOr(Schema.Finite)
  })
})
export type Hosting = typeof Hosting.Type

/** A time to go back to, in ms, or `undo` for how things were before going back. */
export const RestoreTo = Schema.Union([Schema.Finite, Schema.Literal("undo")])
export type RestoreTo = typeof RestoreTo.Type
