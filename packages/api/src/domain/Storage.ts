import { Schema } from "effect"

const Usage = Schema.Struct({ count: Schema.Finite, bytes: Schema.Finite })

/** How much room one person's library takes. Sizes are in bytes. */
export const StorageUsage = Schema.Struct({
  /** Every saved item, trash included, with its title, note, summary and link. */
  items: Usage,
  /** Uploaded images and PDFs, and links that turned out to be files. */
  files: Usage,
  /** Saved copies of link pages, with their images and styles. */
  snapshots: Usage,
  /** Text read from pages and files, which search and agents use. */
  text: Usage,
  /** Embeddings for meaning search, when AI is on. */
  searchIndex: Schema.Finite,
  /** The part of the above that sits in the trash. */
  trash: Usage,
  total: Schema.Finite,
  /** The files and snapshots together, and the room the admin gives each person for them, if there's a limit. */
  room: Schema.Struct({ used: Schema.Finite, limit: Schema.NullOr(Schema.Finite) })
})
export type StorageUsage = typeof StorageUsage.Type
