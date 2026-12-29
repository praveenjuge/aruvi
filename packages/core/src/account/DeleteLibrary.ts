import { Effect, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { decodeRows } from "../Database.ts"
import { FileStorage } from "../files/FileStorage.ts"

const decodeStoredFiles = decodeRows(Schema.Struct({ storage_key: Schema.String }))

/**
 * Erases everything a person kept in Aruvi: items, folders, tags, files in
 * storage, search indexes, activity and settings. Runs before their account
 * is removed, and can't be undone.
 */
export const deleteLibrary = Effect.fn("Account.deleteLibrary")(function*(userId: string) {
  const sql = yield* SqlClient.SqlClient
  const storage = yield* FileStorage
  const files = yield* sql`SELECT storage_key FROM files WHERE user_id = ${userId}`.pipe(
    Effect.flatMap(decodeStoredFiles)
  )
  yield* Effect.gen(function*() {
    yield* sql`DELETE FROM items_fts WHERE rowid IN (SELECT seq FROM items WHERE user_id = ${userId})`
    yield* sql`DELETE FROM chunks WHERE user_id = ${userId}`
    yield* sql`DELETE FROM item_tags WHERE user_id = ${userId}`
    yield* sql`DELETE FROM item_content WHERE item_id IN (SELECT id FROM items WHERE user_id = ${userId})`
    yield* sql`DELETE FROM files WHERE user_id = ${userId}`
    yield* sql`DELETE FROM rule_runs WHERE user_id = ${userId}`
    yield* sql`DELETE FROM feed_entries WHERE user_id = ${userId}`
    yield* sql`DELETE FROM feeds WHERE user_id = ${userId}`
    yield* sql`DELETE FROM shares WHERE user_id = ${userId}`
    yield* sql`DELETE FROM rules WHERE user_id = ${userId}`
    yield* sql`DELETE FROM items WHERE user_id = ${userId}`
    yield* sql`DELETE FROM folders WHERE user_id = ${userId}`
    yield* sql`DELETE FROM tags WHERE user_id = ${userId}`
    yield* sql`DELETE FROM activity WHERE user_id = ${userId}`
    yield* sql`DELETE FROM user_settings WHERE user_id = ${userId}`
    yield* sql`DELETE FROM ai_usage WHERE user_id = ${userId}`
    yield* sql`DELETE FROM agent_access WHERE user_id = ${userId}`
    yield* sql`DELETE FROM api_tokens WHERE user_id = ${userId}`
    yield* sql`DELETE FROM webhooks WHERE user_id = ${userId}`
    yield* sql`DELETE FROM import_parts WHERE user_id = ${userId}`
    yield* sql`DELETE FROM invites WHERE user_id = ${userId}`
  }).pipe(sql.withTransaction)
  // Stored files go once their rows are gone, so a failure here leaves no item pointing at a missing file.
  yield* storage.removeAll(files.map((file) => file.storage_key)).pipe(
    Effect.catch((error) => Effect.logWarning("Couldn't remove a deleted library's files", error))
  )
  yield* Effect.logInfo(`Deleted a library: ${files.length} files`)
})
