import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import { authTables } from "./auth.ts"

/**
 * Aruvi's own tables. Better Auth manages its tables separately, and
 * `PersistedQueue` creates the queue tables. Every row carries `user_id`.
 * Times are milliseconds since the epoch.
 */
const library = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE folders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      parent_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
      -- A smart folder holds a saved search instead of items, so it stays up to date.
      query TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `
  yield* sql`CREATE INDEX folders_user_parent ON folders(user_id, parent_id)`

  yield* sql`
    CREATE TABLE items (
      seq INTEGER PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('link', 'note', 'image', 'pdf')),
      url TEXT,
      url_key TEXT,
      title TEXT NOT NULL DEFAULT '',
      summary TEXT,
      note TEXT NOT NULL DEFAULT '',
      preview_image_url TEXT,
      -- A cover the person chose for a link: a web address or an uploaded image. It wins over the page's own image.
      cover_url TEXT,
      favicon_url TEXT,
      site_name TEXT,
      state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'archived', 'trashed')),
      trashed_at INTEGER,
      read_later_at INTEGER,
      pinned_at INTEGER,
      folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
      source TEXT NOT NULL CHECK (source IN ('web', 'rest', 'mcp')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      saved_at INTEGER NOT NULL
    )
  `
  yield* sql`CREATE UNIQUE INDEX items_user_url ON items(user_id, url_key) WHERE url_key IS NOT NULL`
  // Both match the library's order, newest first, so a page reads straight from the index.
  yield* sql`CREATE INDEX items_user_state_saved ON items(user_id, state, saved_at DESC, seq DESC)`
  yield* sql`CREATE INDEX items_user_folder ON items(user_id, folder_id, state, saved_at DESC, seq DESC)`
  yield* sql`CREATE INDEX items_trashed ON items(state, trashed_at)`
  yield* sql`CREATE INDEX items_user_read_later ON items(user_id, read_later_at) WHERE read_later_at IS NOT NULL`
  yield* sql`CREATE INDEX items_user_pinned ON items(user_id, pinned_at) WHERE pinned_at IS NOT NULL`

  yield* sql`
    CREATE TABLE item_content (
      item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL,
      markdown TEXT,
      word_count INTEGER,
      fetch_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (fetch_status IN ('pending', 'ok', 'failed', 'skipped')),
      fetch_error TEXT,
      content_hash TEXT,
      fetched_at INTEGER,
      summarized_hash TEXT,
      tagged_hash TEXT,
      captioned_hash TEXT,
      embedded_hash TEXT
    )
  `

  // An item's original image or PDF, or a snapshot: a self-contained HTML copy of a link's page.
  yield* sql`
    CREATE TABLE files (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      item_id TEXT REFERENCES items(id) ON DELETE SET NULL,
      kind TEXT NOT NULL DEFAULT 'original' CHECK (kind IN ('original', 'snapshot')),
      -- An image uploaded as a link's cover. Its item keeps it, so undo and redo can switch back to it.
      cover_of TEXT REFERENCES items(id) ON DELETE SET NULL,
      storage_key TEXT NOT NULL,
      backend TEXT NOT NULL CHECK (backend IN ('disk', 's3')),
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      name TEXT,
      created_at INTEGER NOT NULL
    )
  `
  yield* sql`CREATE UNIQUE INDEX files_item ON files(item_id, kind) WHERE item_id IS NOT NULL`

  yield* sql`
    CREATE TABLE tags (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE (user_id, name)
    )
  `
  yield* sql`
    CREATE TABLE item_tags (
      item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL,
      added_by TEXT NOT NULL CHECK (added_by IN ('person', 'ai')),
      created_at INTEGER NOT NULL,
      PRIMARY KEY (item_id, tag_id)
    )
  `
  yield* sql`CREATE INDEX item_tags_tag ON item_tags(tag_id)`

  yield* sql`
    CREATE TABLE chunks (
      id INTEGER PRIMARY KEY,
      item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL,
      model TEXT NOT NULL,
      embedding BLOB NOT NULL
    )
  `
  yield* sql`CREATE INDEX chunks_item ON chunks(item_id)`
  yield* sql`CREATE INDEX chunks_user_model ON chunks(user_id, model)`

  // The FTS rowid is items.seq.
  yield* sql`
    CREATE VIRTUAL TABLE items_fts USING fts5(
      title,
      summary,
      note,
      content,
      tags,
      tokenize = 'porter unicode61 remove_diacritics 2'
    )
  `

  yield* sql`
    CREATE TABLE activity (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      actor_kind TEXT NOT NULL CHECK (actor_kind IN ('person', 'agent', 'system')),
      client_id TEXT,
      client_name TEXT,
      source TEXT NOT NULL,
      action TEXT NOT NULL,
      summary TEXT NOT NULL,
      reason TEXT,
      item_ids TEXT NOT NULL DEFAULT '[]',
      undo TEXT,
      undone_at INTEGER,
      created_at INTEGER NOT NULL
    )
  `
  yield* sql`CREATE INDEX activity_user_created ON activity(user_id, created_at DESC)`

  yield* sql`
    CREATE TABLE user_settings (
      user_id TEXT PRIMARY KEY,
      data TEXT NOT NULL DEFAULT '{}',
      updated_at INTEGER NOT NULL
    )
  `
  yield* sql`
    CREATE TABLE instance_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `
  yield* sql`
    CREATE TABLE ai_usage (
      day TEXT NOT NULL,
      user_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      requests INTEGER NOT NULL DEFAULT 0,
      tokens INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, user_id, kind)
    )
  `
  // When each agent last used a library, and when the person disconnected it.
  // Access tokens issued before `revoked_at` stop working at once.
  yield* sql`
    CREATE TABLE agent_access (
      user_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      last_used_at INTEGER,
      revoked_at INTEGER,
      PRIMARY KEY (user_id, client_id)
    )
  `
})

/**
 * Personal API tokens, read-only access for agents, and webhooks.
 * Tokens are stored only as a SHA-256 hash; the person sees a token once.
 */
const access = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE api_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      access TEXT NOT NULL CHECK (access IN ('read', 'write')),
      created_at INTEGER NOT NULL,
      last_used_at INTEGER
    )
  `
  yield* sql`CREATE INDEX api_tokens_user ON api_tokens(user_id, created_at)`

  // What an agent signed in with OAuth may do. Agents can write unless the person limits them.
  yield* sql`ALTER TABLE agent_access ADD COLUMN access TEXT NOT NULL DEFAULT 'write' CHECK (access IN ('read', 'write'))`

  // Addresses that get every change to the library as a signed POST.
  yield* sql`
    CREATE TABLE webhooks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      url TEXT NOT NULL,
      secret TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_at INTEGER,
      last_status INTEGER,
      last_error TEXT
    )
  `
  yield* sql`CREATE INDEX webhooks_user ON webhooks(user_id)`
})

/** Rules: a saved search and what to do to new items that match it, once each. */
const rules = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`
    CREATE TABLE rules (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      query TEXT NOT NULL,
      actions TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `
  yield* sql`CREATE INDEX rules_user ON rules(user_id, created_at)`
  // Which items each rule has acted on, so it acts once even when it's checked again after a fetch.
  yield* sql`
    CREATE TABLE rule_runs (
      rule_id TEXT NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
      item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (rule_id, item_id)
    )
  `
})

/** Highlights: passages marked in a saved page, each with an optional note. */
const highlights = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`
    CREATE TABLE highlights (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      quote TEXT NOT NULL,
      prefix TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `
  yield* sql`CREATE INDEX highlights_item ON highlights(item_id, created_at)`
  yield* sql`CREATE INDEX highlights_user ON highlights(user_id, created_at)`
})

/**
 * Feeds a person follows, whose new entries are saved as links, and links
 * that show a folder, a tag or one item to anyone who has them.
 */
const feeds = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`
    CREATE TABLE feeds (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      url TEXT NOT NULL,
      title TEXT NOT NULL,
      folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
      read_later INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      checked_at INTEGER,
      last_error TEXT,
      UNIQUE (user_id, url)
    )
  `
  // Entries already seen, so each is saved once, even after it's deleted from the library.
  yield* sql`
    CREATE TABLE feed_entries (
      feed_id TEXT NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,
      entry_key TEXT NOT NULL,
      user_id TEXT NOT NULL,
      saved INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (feed_id, entry_key)
    )
  `
  yield* sql`
    CREATE TABLE shares (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL CHECK (kind IN ('item', 'folder', 'tag')),
      target TEXT NOT NULL,
      expires_at INTEGER,
      created_at INTEGER NOT NULL,
      viewed_at INTEGER
    )
  `
  yield* sql`CREATE INDEX shares_user ON shares(user_id, kind, target)`
})

/**
 * Resurfacing: a reminder brings an item back to Read later at a set time,
 * and Shuffle remembers when an old item was last kept, so it rests a while.
 */
const resurface = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`ALTER TABLE items ADD COLUMN remind_at INTEGER`
  yield* sql`ALTER TABLE items ADD COLUMN reviewed_at INTEGER`
  yield* sql`CREATE INDEX items_remind ON items(remind_at) WHERE remind_at IS NOT NULL`
})

/**
 * Link health and other ways to read a page: HTML the browser extension
 * sent, waiting for the fetch job; the Wayback Machine copy its text came
 * from; and when a link was last checked and found broken.
 */
const links = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`ALTER TABLE item_content ADD COLUMN page_html TEXT`
  yield* sql`ALTER TABLE item_content ADD COLUMN fetch_via TEXT`
  yield* sql`ALTER TABLE item_content ADD COLUMN archive_url TEXT`
  yield* sql`ALTER TABLE item_content ADD COLUMN link_checked_at INTEGER`
  yield* sql`ALTER TABLE item_content ADD COLUMN link_failures INTEGER NOT NULL DEFAULT 0`
  yield* sql`ALTER TABLE item_content ADD COLUMN broken_at INTEGER`
})

/**
 * Invite links: an admin lets one person make an account while sign-ups
 * are off. Only a hash of the link's token is kept. `user_id` is the admin
 * who made it.
 */
const invites = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`
    CREATE TABLE invites (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at INTEGER,
      used_by TEXT
    )
  `
})

/** What's left of an import too large for one day's writing. Each part is some of its links, as JSON. */
const importParts = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`
    CREATE TABLE import_parts (
      seq INTEGER PRIMARY KEY,
      user_id TEXT NOT NULL,
      actor TEXT NOT NULL,
      links TEXT NOT NULL
    )
  `
})

/** When a file was found to belong to no item. On Cloudflare it stays for a while, in case Aruvi goes back in time. */
const deletedFiles = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`ALTER TABLE files ADD COLUMN deleted_at INTEGER`
  yield* sql`CREATE INDEX files_deleted ON files(deleted_at) WHERE item_id IS NULL AND cover_of IS NULL`
})

/** Every file is in the one bucket, so a row needn't say where. */
const oneBucket = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`ALTER TABLE files DROP COLUMN backend`
})

/**
 * Links are checked by when they were last checked, oldest first. One that was
 * never checked counts from when it was saved, so one index holds them all.
 */
const linkChecks = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`
    UPDATE item_content SET link_checked_at = (SELECT i.created_at FROM items i WHERE i.id = item_content.item_id)
    WHERE link_checked_at IS NULL AND item_id IN (SELECT id FROM items WHERE type = 'link')
  `
  yield* sql`CREATE INDEX item_content_link_checked ON item_content(link_checked_at) WHERE link_checked_at IS NOT NULL`
})

/** What a file takes in the bucket, when that isn't its size: snapshots are kept zipped. */
const storedSize = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`ALTER TABLE files ADD COLUMN stored_size INTEGER`
})

export const migrations: Record<string, Effect.Effect<void, unknown, SqlClient.SqlClient>> = {
  "0001_library": library,
  "0002_access": access,
  "0003_rules": rules,
  "0004_highlights": highlights,
  "0005_feeds": feeds,
  "0006_resurface": resurface,
  "0007_links": links,
  "0008_invites": invites,
  "0009_auth": authTables,
  "0010_import_parts": importParts,
  "0011_deleted_files": deletedFiles,
  "0012_one_bucket": oneBucket,
  "0013_link_checks": linkChecks,
  "0014_stored_size": storedSize
}
