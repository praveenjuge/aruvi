import { Schema } from "effect"

const Usage = Schema.Struct({ count: Schema.Finite, bytes: Schema.Finite })

/** How much room one person's library takes. Sizes are in bytes. */
export const StorageUsage = Schema.Struct({
  items: Usage,
  files: Usage,
  snapshots: Usage,
  text: Usage,
  searchIndex: Schema.Finite,
  trash: Usage,
  total: Schema.Finite,
  room: Schema.Struct({ used: Schema.Finite, limit: Schema.NullOr(Schema.Finite) })
})
export type StorageUsage = typeof StorageUsage.Type
