import { Effect, Layer, Schedule } from "effect"
import { SqlClient } from "effect/sql"
import { decodeHtml, extractPage } from "../extract/Extract.ts"
import { FetchFailed, SafeFetch } from "../extract/SafeFetch.ts"
import { Library } from "../library/Library.ts"
import { type FetchLinkJob, JobQueues } from "./Jobs.ts"

const sha256 = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex")

/** Fetches a saved link and stores its clean text. Safe to run twice. */
export const fetchLink = Effect.fn("Worker.fetchLink")(function*(job: FetchLinkJob, attempt: number, maxAttempts: number) {
  const sql = yield* SqlClient.SqlClient
  const fetcher = yield* SafeFetch
  const library = yield* Library
  const [item] = yield* sql<{ url: string | null; type: string; title: string; fetch_status: string }>`
    SELECT i.url, i.type, i.title, c.fetch_status FROM items i JOIN item_content c ON c.item_id = i.id
    WHERE i.id = ${job.itemId} AND i.user_id = ${job.userId}
  `
  if (item === undefined || item.url === null || item.type !== "link" || item.fetch_status === "ok") return

  const fail = (message: string) =>
    sql`UPDATE item_content SET fetch_status = 'failed', fetch_error = ${message}, fetched_at = ${Date.now()} WHERE item_id = ${job.itemId}`.pipe(
      Effect.andThen(library.itemsChanged(job.userId, [job.itemId]))
    )

  const outcome = yield* Effect.gen(function*() {
    const page = yield* fetcher.get(item.url!)
    if (!/html|xml/i.test(page.contentType) && page.contentType !== "") {
      return yield* new FetchFailed({ message: "That address isn't a web page Aruvi can read.", retryable: false })
    }
    return { page, extracted: yield* extractPage(decodeHtml(page.body, page.contentType), page.url).pipe(
      Effect.mapError(() => new FetchFailed({ message: "The page couldn't be read.", retryable: false }))
    ) }
  }).pipe(Effect.result)

  if (outcome._tag === "Failure") {
    const error = outcome.failure
    if (error.retryable && attempt < maxAttempts) return yield* error
    return yield* fail(error.message)
  }
  const { extracted } = outcome.success
  if (extracted.markdown === "" && extracted.title === "") return yield* fail("The page had no text Aruvi could read.")

  yield* Effect.gen(function*() {
    const now = Date.now()
    yield* sql`
      UPDATE items SET
        title = CASE WHEN title = '' THEN ${extracted.title} ELSE title END,
        preview_image_url = ${extracted.imageUrl},
        favicon_url = ${extracted.faviconUrl},
        site_name = ${extracted.siteName},
        updated_at = ${now}
      WHERE id = ${job.itemId} AND user_id = ${job.userId}
    `
    yield* sql`
      UPDATE item_content SET markdown = ${extracted.markdown}, word_count = ${extracted.wordCount},
        content_hash = ${sha256(extracted.markdown)}, fetch_status = 'ok', fetch_error = NULL, fetched_at = ${now}
      WHERE item_id = ${job.itemId}
    `
  }).pipe(sql.withTransaction)
  yield* library.itemsChanged(job.userId, [job.itemId])
})

const fetchAttempts = 3

/** Runs the background workers for as long as the server runs. */
export const WorkerLive = Layer.effectDiscard(Effect.gen(function*() {
  const queues = yield* JobQueues
  const library = yield* Library

  const fetchWorker = queues.fetchLink.take((job, { attempts }) =>
    fetchLink(job, attempts, fetchAttempts).pipe(
      Effect.catchDefect((defect) => Effect.logError("A link fetch crashed", defect).pipe(Effect.andThen(Effect.die(defect))))
    )
  ).pipe(
    Effect.catchCause((cause) => Effect.logDebug("Fetch will be retried", cause)),
    Effect.forever
  )

  yield* Effect.forkScoped(fetchWorker)
  yield* Effect.forkScoped(fetchWorker)
  yield* Effect.forkScoped(
    library.purgeExpiredTrash.pipe(
      Effect.tap((count) => count > 0 ? Effect.logInfo(`Removed ${count} items from the trash after 30 days`) : Effect.void),
      Effect.catchCause((cause) => Effect.logError("Trash purge failed", cause)),
      Effect.repeat(Schedule.spaced("1 hour"))
    )
  )
}))
