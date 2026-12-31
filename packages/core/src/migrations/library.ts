import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import { packVectors } from "../ai/VectorBytes.ts"

/**
 * One person's library. `PersistedQueue` creates the queue tables itself.
 * Times are milliseconds since the epoch.
 */
const library = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE folders (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      parent_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
      -- A smart folder holds a saved search instead of items, so it stays up to date.
      query TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `
  yield* sql`CREATE INDEX folders_parent ON folders(parent_id)`

  yield* sql`
    CREATE TABLE items (
      seq INTEGER PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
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
  yield* sql`CREATE UNIQUE INDEX items_url ON items(url_key) WHERE url_key IS NOT NULL`
  // Both match the library's order, newest first, so a page reads straight from the index.
  yield* sql`CREATE INDEX items_state_saved ON items(state, saved_at DESC, seq DESC)`
  yield* sql`CREATE INDEX items_folder ON items(folder_id, state, saved_at DESC, seq DESC)`
  yield* sql`CREATE INDEX items_trashed ON items(state, trashed_at)`
  yield* sql`CREATE INDEX items_read_later ON items(read_later_at) WHERE read_later_at IS NOT NULL`
  yield* sql`CREATE INDEX items_remind ON items(remind_at) WHERE remind_at IS NOT NULL`
  yield* sql`CREATE INDEX items_pinned ON items(pinned_at) WHERE pinned_at IS NOT NULL`

  yield* sql`
    CREATE TABLE item_content (
      item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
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

  yield* sql`
    CREATE TABLE files (
      id TEXT PRIMARY KEY,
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
      name TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL
    )
  `
  yield* sql`
    CREATE TABLE item_tags (
      item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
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
      model TEXT NOT NULL,
      embedding BLOB NOT NULL
    )
  `
  yield* sql`CREATE INDEX chunks_item ON chunks(item_id)`
  yield* sql`CREATE INDEX chunks_model ON chunks(model)`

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
  yield* sql`CREATE INDEX activity_created ON activity(created_at DESC)`

  yield* sql`
    CREATE TABLE settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      data TEXT NOT NULL DEFAULT '{}',
      updated_at INTEGER NOT NULL
    )
  `
  yield* sql`
    CREATE TABLE ai_usage (
      day TEXT NOT NULL,
      kind TEXT NOT NULL,
      requests INTEGER NOT NULL DEFAULT 0,
      tokens INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, kind)
    )
  `

  yield* sql`
    CREATE TABLE webhooks (
      id TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      secret TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_at INTEGER,
      last_status INTEGER,
      last_error TEXT
    )
  `

  yield* sql`
    CREATE TABLE rules (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      query TEXT NOT NULL,
      actions TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `
  yield* sql`
    CREATE TABLE rule_runs (
      rule_id TEXT NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
      item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (rule_id, item_id)
    )
  `

  yield* sql`
    CREATE TABLE highlights (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      quote TEXT NOT NULL,
      prefix TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `
  yield* sql`CREATE INDEX highlights_item ON highlights(item_id, created_at)`
  yield* sql`CREATE INDEX highlights_created ON highlights(created_at)`

  yield* sql`
    CREATE TABLE feeds (
      id TEXT PRIMARY KEY,
      url TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
      read_later INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      checked_at INTEGER,
      last_error TEXT
    )
  `
  // Entries already seen, so each is saved once, even after it's deleted from the library.
  yield* sql`
    CREATE TABLE feed_entries (
      feed_id TEXT NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,
      entry_key TEXT NOT NULL,
      saved INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (feed_id, entry_key)
    )
  `
  yield* sql`
    CREATE TABLE shares (
      id TEXT PRIMARY KEY,
      token TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL CHECK (kind IN ('item', 'folder', 'tag')),
      target TEXT NOT NULL,
      expires_at INTEGER,
      created_at INTEGER NOT NULL,
      viewed_at INTEGER
    )
  `
  yield* sql`CREATE INDEX shares_target ON shares(kind, target)`

  yield* sql`
    CREATE TABLE import_parts (
      seq INTEGER PRIMARY KEY,
      actor TEXT NOT NULL,
      links TEXT NOT NULL
    )
  `
})

const speed = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient

  // How many items outside the trash have each tag, kept up to date, so nobody has to go over all of them to know.
  yield* sql`ALTER TABLE tags ADD COLUMN person_count INTEGER NOT NULL DEFAULT 0`
  yield* sql`ALTER TABLE tags ADD COLUMN ai_count INTEGER NOT NULL DEFAULT 0`
  yield* sql`
    UPDATE tags SET person_count = n.person, ai_count = n.ai FROM (
      SELECT it.tag_id, SUM(it.added_by = 'person') AS person, SUM(it.added_by = 'ai') AS ai
      FROM item_tags it JOIN items i ON i.id = it.item_id WHERE i.state != 'trashed' GROUP BY it.tag_id
    ) n WHERE n.tag_id = tags.id
  `
  yield* sql`
    CREATE TRIGGER item_tags_added AFTER INSERT ON item_tags
    WHEN (SELECT state FROM items WHERE id = NEW.item_id) != 'trashed' BEGIN
      UPDATE tags SET person_count = person_count + (NEW.added_by = 'person'), ai_count = ai_count + (NEW.added_by = 'ai') WHERE id = NEW.tag_id;
    END
  `
  // An item's own row is gone by the time its tags go with it, so items_deleted counts those.
  yield* sql`
    CREATE TRIGGER item_tags_removed AFTER DELETE ON item_tags
    WHEN (SELECT state FROM items WHERE id = OLD.item_id) != 'trashed' BEGIN
      UPDATE tags SET person_count = person_count - (OLD.added_by = 'person'), ai_count = ai_count - (OLD.added_by = 'ai') WHERE id = OLD.tag_id;
    END
  `
  yield* sql`
    CREATE TRIGGER item_tags_origin AFTER UPDATE OF added_by ON item_tags
    WHEN OLD.added_by != NEW.added_by AND (SELECT state FROM items WHERE id = NEW.item_id) != 'trashed' BEGIN
      UPDATE tags SET person_count = person_count + (NEW.added_by = 'person') - (OLD.added_by = 'person'),
        ai_count = ai_count + (NEW.added_by = 'ai') - (OLD.added_by = 'ai') WHERE id = NEW.tag_id;
    END
  `
  yield* sql`
    CREATE TRIGGER items_trashed_tags AFTER UPDATE OF state ON items
    WHEN OLD.state != 'trashed' AND NEW.state = 'trashed' BEGIN
      UPDATE tags SET person_count = person_count - (it.added_by = 'person'), ai_count = ai_count - (it.added_by = 'ai')
      FROM item_tags it WHERE it.item_id = NEW.id AND it.tag_id = tags.id;
    END
  `
  yield* sql`
    CREATE TRIGGER items_restored_tags AFTER UPDATE OF state ON items
    WHEN OLD.state = 'trashed' AND NEW.state != 'trashed' BEGIN
      UPDATE tags SET person_count = person_count + (it.added_by = 'person'), ai_count = ai_count + (it.added_by = 'ai')
      FROM item_tags it WHERE it.item_id = NEW.id AND it.tag_id = tags.id;
    END
  `
  yield* sql`
    CREATE TRIGGER items_deleted BEFORE DELETE ON items WHEN OLD.state != 'trashed' BEGIN
      UPDATE tags SET person_count = person_count - (it.added_by = 'person'), ai_count = ai_count - (it.added_by = 'ai')
      FROM item_tags it WHERE it.item_id = OLD.id AND it.tag_id = tags.id;
    END
  `

  // It keeps no copy of the text, only where the words are. SearchIndex.ts fills it, a part at a time.
  yield* sql`DROP TABLE items_fts`
  yield* sql`
    CREATE VIRTUAL TABLE items_fts USING fts5(
      title,
      summary,
      note,
      content,
      tags,
      content = '',
      contentless_delete = 1,
      prefix = '1 2 3',
      tokenize = 'porter unicode61 remove_diacritics 2'
    )
  `
  // Items below this seq aren't in the search index yet. No row means all of them are.
  yield* sql`CREATE TABLE search_unfilled (id INTEGER PRIMARY KEY CHECK (id = 1), below INTEGER NOT NULL)`

  // All of an item's passages in one row, a byte for each number. By seq rather than id, it takes one written row instead of two.
  yield* sql`
    CREATE TABLE item_vectors (
      seq INTEGER PRIMARY KEY REFERENCES items(seq) ON DELETE CASCADE,
      model TEXT NOT NULL,
      passages INTEGER NOT NULL,
      vectors BLOB NOT NULL
    )
  `
  let after = 0
  while (true) {
    const some = yield* sql<{ seq: number }>`SELECT seq FROM items WHERE seq > ${after} ORDER BY seq LIMIT 500`
    if (some.length === 0) break
    const last = some.at(-1)!.seq
    const rows = yield* sql<{ seq: number; model: string; embedding: Uint8Array }>`
      SELECT i.seq, c.model, c.embedding FROM items i CROSS JOIN chunks c ON c.item_id = i.id
      WHERE i.seq > ${after} AND i.seq <= ${last} ORDER BY i.seq, c.id
    `
    for (const [seq, passages] of Map.groupBy(rows, (row) => row.seq)) {
      yield* sql`INSERT INTO item_vectors ${
        sql.insert({
          seq,
          model: passages[0]!.model,
          passages: passages.length,
          vectors: packVectors(passages.map(({ embedding }) => new Float32Array(new Uint8Array(embedding).buffer)))
        })
      }`
    }
    after = last
  }
  yield* sql`DROP TABLE chunks`
})

export const libraryMigrations: Record<string, Effect.Effect<void, unknown, SqlClient.SqlClient>> = {
  "0001_library": library,
  "0002_speed": speed
}
