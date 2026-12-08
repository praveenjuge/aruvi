import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import { decodeHtml } from "../extract/Extract.ts"
import { SafeFetch } from "../extract/SafeFetch.ts"
import { Files } from "../files/Files.ts"
import type { SnapshotJob } from "../jobs/Jobs.ts"
import { Library } from "../library/Library.ts"
import { UserSettings } from "../UserSettings.ts"
import { archivePage, MAX_SNAPSHOT_SIZE } from "./Archive.ts"

/**
 * Keeps a copy of a saved link's page, so it still reads after the link
 * dies. Runs after the page's text is read, unless the person turned
 * snapshots off. Safe to run twice: a second run replaces the first copy.
 */
export const takeSnapshot = Effect.fn("Snapshot.take")(function*(job: SnapshotJob, attempt: number, maxAttempts: number) {
  const sql = yield* SqlClient.SqlClient
  const settings = yield* UserSettings
  if (!(yield* settings.get(job.userId)).snapshots) return
  const [item] = yield* sql<{ url: string }>`
    SELECT url FROM items WHERE id = ${job.itemId} AND user_id = ${job.userId} AND type = 'link' AND url IS NOT NULL
  `
  if (item === undefined) return

  const fetcher = yield* SafeFetch
  const page = yield* fetcher.get(item.url, { maxBytes: MAX_SNAPSHOT_SIZE }).pipe(
    // A busy site is tried again later; a page that can't be fetched has no snapshot.
    Effect.catchIf((error) => !error.retryable || attempt >= maxAttempts, () => Effect.undefined)
  )
  if (page === undefined || !/html/i.test(page.contentType)) return

  const html = yield* archivePage(decodeHtml(page.body, page.contentType), page.url, fetcher.get)
  if (html.byteLength > MAX_SNAPSHOT_SIZE) return yield* Effect.logInfo("A page was too large to keep a snapshot of")
  if (yield* (yield* Files).saveSnapshot(job.userId, job.itemId, html)) {
    yield* (yield* Library).itemsChanged(job.userId, [job.itemId])
  }
})
