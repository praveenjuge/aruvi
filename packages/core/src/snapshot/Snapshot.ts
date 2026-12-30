import { Context, Effect } from "effect"
import { SqlClient } from "effect/sql"
import { decodeHtml } from "../extract/Extract.ts"
import { type FetchedPage, SafeFetch } from "../extract/SafeFetch.ts"
import { Files } from "../files/Files.ts"
import type { SnapshotJob } from "../jobs/Jobs.ts"
import { Library } from "../library/Library.ts"
import { UserSettings } from "../UserSettings.ts"
import { archivePage, MAX_SNAPSHOT_SIZE } from "./Archive.ts"

type Page = Pick<FetchedPage, "url" | "contentType" | "body">

/** Pages just fetched for their text, by item. A larger page, or one too many, is fetched again. */
const FetchedPages = Context.Reference("aruvi/FetchedPages", { defaultValue: () => new Map<string, Page>() })
const MAX_KEPT = 10
const MAX_KEPT_SIZE = 2 * 1024 * 1024

/** Hands a page to the snapshot that follows, so its site isn't asked for it twice. */
export const keepForSnapshot = (itemId: string, { url, contentType, body }: Page) =>
  Effect.map(FetchedPages, (pages) => {
    if (pages.size < MAX_KEPT && body.byteLength <= MAX_KEPT_SIZE) pages.set(itemId, { url, contentType, body })
  })

const takeKept = (itemId: string) =>
  Effect.map(FetchedPages, (pages) => {
    const page = pages.get(itemId)
    pages.delete(itemId)
    return page
  })

/**
 * Keeps a copy of a saved link's page, so it still reads after the link
 * dies. Runs after the page's text is read, unless the person turned
 * snapshots off. Safe to run twice: a second run replaces the first copy.
 */
export const takeSnapshot = Effect.fn("Snapshot.take")(function*(job: SnapshotJob, attempt: number, maxAttempts: number) {
  const sql = yield* SqlClient.SqlClient
  const settings = yield* UserSettings
  const kept = yield* takeKept(job.itemId)
  if (!(yield* settings.get(job.userId)).snapshots) return
  const { limit, used } = yield* (yield* Files).room
  if (limit !== null && used >= limit) return
  const [item] = yield* sql<{ url: string }>`
    SELECT url FROM items WHERE id = ${job.itemId} AND user_id = ${job.userId} AND type = 'link' AND url IS NOT NULL
  `
  if (item === undefined) return

  const fetcher = yield* SafeFetch
  const page = kept ?? (yield* fetcher.get(item.url, { maxBytes: MAX_SNAPSHOT_SIZE }).pipe(
    // A busy site is tried again later; a page that can't be fetched has no snapshot.
    Effect.catchIf((error) => !error.retryable || attempt >= maxAttempts, () => Effect.undefined)
  ))
  if (page === undefined || !/html/i.test(page.contentType)) return

  const html = yield* archivePage(decodeHtml(page.body, page.contentType), page.url, fetcher.get)
  if (html.byteLength > MAX_SNAPSHOT_SIZE) return yield* Effect.logInfo("A page was too large to keep a snapshot of")
  if (yield* (yield* Files).saveSnapshot(job.userId, job.itemId, html)) {
    yield* (yield* Library).itemsChanged(job.userId, [job.itemId])
  }
})
