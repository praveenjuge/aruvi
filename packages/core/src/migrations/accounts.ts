import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import { authTables } from "./auth.ts"

/** Everyone's accounts and how they get in, next to Better Auth's own tables. Times are milliseconds since the epoch. */
const accounts = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient

  // Links that each let one person make an account. `user_id` is the admin who made it.
  yield* sql`
    CREATE TABLE invites (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at INTEGER,
      used_by TEXT
    )
  `

  // Personal API tokens. Only a hash is kept, so the person sees a token once.
  yield* sql`
    CREATE TABLE api_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      access TEXT NOT NULL CHECK (access IN ('read', 'write')),
      created_at INTEGER NOT NULL,
      last_used_at INTEGER
    )
  `
  yield* sql`CREATE INDEX api_tokens_user ON api_tokens(user_id, created_at)`

  // When each agent last used a library, and when the person disconnected it.
  // Access tokens issued before `revoked_at` stop working at once.
  yield* sql`
    CREATE TABLE agent_access (
      user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      client_id TEXT NOT NULL,
      last_used_at INTEGER,
      revoked_at INTEGER,
      -- Agents can write unless the person limits them.
      access TEXT NOT NULL DEFAULT 'write' CHECK (access IN ('read', 'write')),
      PRIMARY KEY (user_id, client_id)
    )
  `

  // What the admin set for everyone, as JSON in one row.
  yield* sql`
    CREATE TABLE instance_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      data TEXT NOT NULL
    )
  `
  // What each library last said it uses.
  yield* sql`
    CREATE TABLE library_usage (
      -- Outlives the account until the day is over: what it used is still gone from what everyone shares.
      user_id TEXT PRIMARY KEY,
      day INTEGER NOT NULL,
      rows INTEGER NOT NULL,
      ai_paused_until INTEGER,
      data TEXT NOT NULL
    )
  `
})

export const accountsMigrations: Record<string, Effect.Effect<void, unknown, SqlClient.SqlClient>> = {
  "0001_auth": authTables,
  "0002_accounts": accounts
}
