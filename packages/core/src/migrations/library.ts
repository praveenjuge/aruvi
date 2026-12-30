import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/**
 * One person's library. `PersistedQueue` creates the queue tables itself.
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
      saved_at INTEGER NOT NULL,
      -- When a reminder brings it back to Read later, and when Shuffle last showed it.
      remind_at INTEGER,
      reviewed_at INTEGER
    )
  `
  yield* sql`CREATE UNIQUE INDEX items_user_url ON items(user_id, url_key) WHERE url_key IS NOT NULL`
  // Both match the library's order, newest first, so a page reads straight from the index.
  yield* sql`CREATE INDEX items_user_state_saved ON items(user_id, state, saved_at DESC, seq DESC)`
  yield* sql`CREATE INDEX items_user_folder ON items(user_id, folder_id, state, saved_at DESC, seq DESC)`
  yield* sql`CREATE INDEX items_trashed ON items(state, trashed_at)`
  yield* sql`CREATE INDEX items_user_read_later ON items(user_id, read_later_at) WHERE read_later_at IS NOT NULL`
  yield* sql`CREATE INDEX items_remind ON items(remind_at) WHERE remind_at IS NOT NULL`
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
      fetched_at INTEGER,
      -- HTML the browser extension sent, waiting for the fetch job.
      page_html TEXT,
      -- How the text was read, and the Wayback Machine copy it came from, if it did.
      fetch_via TEXT,
      archive_url TEXT,
      -- When the link was last checked. One never checked counts from when it was saved.
      link_checked_at INTEGER,
      link_failures INTEGER NOT NULL DEFAULT 0,
      broken_at INTEGER,
      -- What each AI job last read, so it doesn't read the same thing twice.
      summarized_hash TEXT,
      captioned_hash TEXT,
      embedded_hash TEXT
    )
  `
  yield* sql`CREATE INDEX item_content_link_checked ON item_content(link_checked_at) WHERE link_checked_at IS NOT NULL`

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
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      -- What it takes in the bucket, when that isn't its size: snapshots are kept zipped.
      stored_size INTEGER,
      name TEXT,
      created_at INTEGER NOT NULL
    )
  `
  yield* sql`CREATE UNIQUE INDEX files_item ON files(item_id, kind) WHERE item_id IS NOT NULL`
  yield* sql`CREATE INDEX files_orphans ON files(id) WHERE item_id IS NULL AND cover_of IS NULL`
  // What the files take together, kept up to date, so nobody has to go over all of them to know.
  yield* sql`CREATE TABLE files_size (id INTEGER PRIMARY KEY CHECK (id = 1), bytes INTEGER NOT NULL)`
  yield* sql`INSERT INTO files_size (id, bytes) VALUES (1, 0)`
  yield* sql`
    CREATE TRIGGER files_size_added AFTER INSERT ON files BEGIN
      UPDATE files_size SET bytes = bytes + COALESCE(NEW.stored_size, NEW.size);
    END
  `
  yield* sql`
    CREATE TRIGGER files_size_removed AFTER DELETE ON files BEGIN
      UPDATE files_size SET bytes = bytes - COALESCE(OLD.stored_size, OLD.size);
    END
  `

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
    CREATE TABLE ai_usage (
      day TEXT NOT NULL,
      user_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      requests INTEGER NOT NULL DEFAULT 0,
      tokens INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, user_id, kind)
    )
  `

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

  // Rules: a saved search and what to do to new items that match it, once each.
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

  // Passages marked in a saved page, each with an optional note.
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

  // Feeds the person follows, whose new entries are saved as links.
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

  // What's left of an import too large for one day's writing. Each part is some of its links, as JSON.
  yield* sql`
    CREATE TABLE import_parts (
      seq INTEGER PRIMARY KEY,
      user_id TEXT NOT NULL,
      actor TEXT NOT NULL,
      links TEXT NOT NULL
    )
  `
})

export const libraryMigrations: Record<string, Effect.Effect<void, unknown, SqlClient.SqlClient>> = {
  "0001_library": library
}
