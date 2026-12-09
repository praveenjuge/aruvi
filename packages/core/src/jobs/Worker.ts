import { Clock, Effect, Layer, RcMap, Schedule, Schema, Semaphore } from "effect"
import { runAiJob, runBackfill, SCANNED_PDF_TEXT, sha256 } from "../ai/AiWork.ts"
import { queueAi } from "../ai/Queue.ts"
import { SqlClient } from "effect/sql"
import { decodeRows } from "../Database.ts"
import { FetchStatus, ItemType } from "@aruvi/api/domain/Item"
import { decodeHtml, extractPage } from "../extract/Extract.ts"
import { extractPdf } from "../extract/Pdf.ts"
import { Files } from "../files/Files.ts"
import { sniffFile } from "../files/FileTypes.ts"
import { FetchFailed, SafeFetch } from "../extract/SafeFetch.ts"
import { extractSite } from "../extract/Sites.ts"
import { waybackCopy } from "../extract/Wayback.ts"
import { Webhooks } from "../hooks/Webhooks.ts"
import { Library } from "../library/Library.ts"
import { checkLinks } from "../library/LinkHealth.ts"
import { backupDays, dailyBackup } from "../ops/Backups.ts"
import { checkForUpdate } from "../ops/Updates.ts"
import { queueRules } from "../rules/Queue.ts"
import { Rules } from "../rules/Rules.ts"
import { Feeds } from "../feeds/Feeds.ts"
import { takeSnapshot } from "../snapshot/Snapshot.ts"
import { type ExtractFileJob, type FetchLinkJob, JobQueues, Jobs } from "./Jobs.ts"

const decodeLinkRows = decodeRows(Schema.Struct({
  url: Schema.NullOr(Schema.String),
  type: ItemType,
  title: Schema.String,
  created_at: Schema.Finite,
  fetch_status: FetchStatus,
  page_html: Schema.NullOr(Schema.String),
  fetch_via: Schema.NullOr(Schema.String)
}))

/** Checks an item against rules again once its text is in, since a rule may look for words in it. */
export const recheckRules = Effect.fnUntraced(function*(userId: string, itemId: string, stage: string) {
  yield* queueRules(yield* SqlClient.SqlClient, yield* Jobs)(userId, [itemId], `${stage}:${itemId}`)
})

/** Fetches a saved link and stores its clean text. Safe to run twice. */
export const fetchLink = Effect.fn("Worker.fetchLink")(function*(job: FetchLinkJob, attempt: number, maxAttempts: number) {
  const sql = yield* SqlClient.SqlClient
  const fetcher = yield* SafeFetch
  const library = yield* Library
  const files = yield* Files
  const [item] = yield* sql`
    SELECT i.url, i.type, i.title, i.created_at, c.fetch_status, c.page_html, c.fetch_via
    FROM items i JOIN item_content c ON c.item_id = i.id
    WHERE i.id = ${job.itemId} AND i.user_id = ${job.userId}
  `.pipe(Effect.flatMap(decodeLinkRows))
  if (item === undefined || item.url === null || item.type !== "link" || item.fetch_status === "ok") return
  const url = item.url
  const wayback = item.fetch_via === "wayback"

  // The page's HTML and the Wayback request are used once, whatever happens.
  const fail = (message: string) =>
    Clock.currentTimeMillis.pipe(
      Effect.flatMap((now) =>
        sql`UPDATE item_content SET fetch_status = 'failed', fetch_error = ${message}, fetched_at = ${now},
          page_html = NULL, fetch_via = NULL WHERE item_id = ${job.itemId}`
      ),
      Effect.andThen(library.itemsChanged(job.userId, [job.itemId]))
    )

  const readFailed = Effect.mapError(() => new FetchFailed({ message: "The page couldn't be read.", retryable: false }))

  // HTML the browser extension sent is read as it is, so pages behind a sign-in or a cookie banner come through.
  if (item.page_html !== null) {
    const fromHtml = yield* extractPage(item.page_html, url, { videoFetch: fetcher.videoFetch }).pipe(readFailed, Effect.result)
    if (fromHtml._tag === "Success" && (fromHtml.success.markdown !== "" || fromHtml.success.title !== "")) {
      return yield* store(job, fromHtml.success, { archiveUrl: null, live: true })
    }
    // When it had nothing to read, the page is fetched as usual.
    yield* sql`UPDATE item_content SET page_html = NULL WHERE item_id = ${job.itemId}`
  }

  if (wayback) {
    const copy = yield* waybackCopy(fetcher.get, url, item.created_at).pipe(
      Effect.flatMap(({ page, archiveUrl }) =>
        /html|xml/i.test(page.contentType) || page.contentType === ""
          ? extractPage(decodeHtml(page.body, page.contentType), url, {}).pipe(readFailed, Effect.map((extracted) => ({ extracted, archiveUrl })))
          : Effect.fail(new FetchFailed({ message: "The Wayback Machine's copy isn't a page Aruvi can read.", retryable: false }))
      ),
      Effect.result
    )
    if (copy._tag === "Failure") {
      if (copy.failure.retryable && attempt < maxAttempts) return yield* copy.failure
      return yield* fail(copy.failure.message)
    }
    if (copy.success.extracted.markdown === "") return yield* fail("The Wayback Machine's copy had no text Aruvi could read.")
    return yield* store(job, copy.success.extracted, { archiveUrl: copy.success.archiveUrl, live: false })
  }

  const fetchPage = Effect.gen(function*() {
    const page = yield* fetcher.get(url, { maxBytes: 50 * 1024 * 1024 })
    // A link to an image or a PDF becomes that kind of item, with the file saved.
    if (sniffFile(page.body) !== undefined && !/html/i.test(page.contentType)) {
      return { page, extracted: undefined }
    }
    if (!/html|xml/i.test(page.contentType) && page.contentType !== "") {
      return yield* new FetchFailed({ message: "That address isn't a web page Aruvi can read.", retryable: false })
    }
    return { page, extracted: yield* extractPage(decodeHtml(page.body, page.contentType), page.url, { videoFetch: fetcher.videoFetch }).pipe(
      Effect.mapError(() => new FetchFailed({ message: "The page couldn't be read.", retryable: false }))
    ) }
  })
  // A site Aruvi knows is read through its API; when that fails, the page is read instead.
  const fromSite = extractSite(url, fetcher.get)
  const outcome = yield* (fromSite === undefined ? fetchPage : fromSite.pipe(
    Effect.map((extracted) => ({ page: undefined, extracted })),
    Effect.catch((siteError) =>
      fetchPage.pipe(Effect.mapError((error) =>
        // Many of these sites refuse page fetches; when their API was only busy, try it again later.
        siteError.retryable && !error.retryable ? new FetchFailed({ message: error.message, retryable: true }) : error
      ))
    )
  )).pipe(Effect.result)

  if (outcome._tag === "Success" && outcome.success.extracted === undefined && outcome.success.page !== undefined) {
    const attached = yield* files.attachToLink(job.userId, job.itemId, outcome.success.page.body, outcome.success.page.url)
    if (!attached) return yield* fail("That file couldn't be saved.")
    yield* sql`UPDATE item_content SET fetch_status = 'pending', fetch_error = NULL WHERE item_id = ${job.itemId}`
    return yield* library.itemsChanged(job.userId, [job.itemId])
  }

  if (outcome._tag === "Failure") {
    const error = outcome.failure
    if (error.retryable && attempt < maxAttempts) return yield* error
    return yield* fail(error.message)
  }
  const extracted = outcome.success.extracted!
  if (extracted.markdown === "" && extracted.title === "") return yield* fail("The page had no text Aruvi could read.")

  yield* store(job, extracted, { archiveUrl: null, live: true })
})

/**
 * Stores a page's text and details, then sends the item on to rules, AI and
 * a snapshot. `live` means the page itself was read, so the link works.
 */
const store = Effect.fnUntraced(function*(
  job: FetchLinkJob,
  extracted: Effect.Success<ReturnType<typeof extractPage>>,
  options: { readonly archiveUrl: string | null; readonly live: boolean }
) {
  const sql = yield* SqlClient.SqlClient
  const library = yield* Library
  const contentHash = yield* sha256(extracted.markdown)
  const now = yield* Clock.currentTimeMillis
  yield* Effect.gen(function*() {
    yield* sql`
      UPDATE items SET
        title = CASE WHEN title = '' THEN ${extracted.title} ELSE title END,
        preview_image_url = COALESCE(${extracted.imageUrl}, preview_image_url),
        favicon_url = COALESCE(${extracted.faviconUrl}, favicon_url),
        site_name = COALESCE(${extracted.siteName}, site_name),
        updated_at = ${now}
      WHERE id = ${job.itemId} AND user_id = ${job.userId}
    `
    yield* sql`
      UPDATE item_content SET markdown = ${extracted.markdown}, word_count = ${extracted.wordCount},
        content_hash = ${contentHash}, fetch_status = 'ok', fetch_error = NULL, fetched_at = ${now},
        page_html = NULL, fetch_via = NULL, archive_url = ${options.archiveUrl}
      WHERE item_id = ${job.itemId}
    `
    if (options.live) {
      yield* sql`UPDATE item_content SET link_checked_at = ${now}, link_failures = 0, broken_at = NULL WHERE item_id = ${job.itemId}`
    }
  }).pipe(sql.withTransaction)
  yield* library.itemsChanged(job.userId, [job.itemId])
  yield* recheckRules(job.userId, job.itemId, "fetched")
  yield* queueAi(job.userId, job.itemId, "link")
  // A snapshot reads the live page, which a Wayback copy stands in for because it's gone.
  if (options.live) yield* (yield* Jobs).snapshot(job)
})

/** Reads a PDF's text so it can be searched. Images and scanned PDFs wait for AI to read them. */
export const extractFile = Effect.fn("Worker.extractFile")(function*(job: ExtractFileJob) {
  const sql = yield* SqlClient.SqlClient
  const files = yield* Files
  const library = yield* Library
  const file = yield* files.bytesOfItem(job.userId, job.itemId)
  if (file === undefined) return
  if (file.mimeType !== "application/pdf") {
    yield* sql`UPDATE item_content SET fetch_status = 'skipped', fetch_error = NULL WHERE item_id = ${job.itemId} AND fetch_status = 'pending'`
    yield* library.itemsChanged(job.userId, [job.itemId])
    return yield* queueAi(job.userId, job.itemId, "image")
  }
  const result = yield* extractPdf(file.bytes).pipe(Effect.option)
  const now = yield* Clock.currentTimeMillis
  if (result._tag === "None") {
    yield* sql`UPDATE item_content SET fetch_status = 'failed', fetch_error = 'The PDF couldn''t be read.', fetched_at = ${now} WHERE item_id = ${job.itemId}`
    return yield* library.itemsChanged(job.userId, [job.itemId])
  }
  const { text, title } = result.value
  const contentHash = yield* sha256(text)
  yield* Effect.gen(function*() {
    if (title !== null) {
      yield* sql`UPDATE items SET title = ${title}, updated_at = ${now} WHERE id = ${job.itemId} AND title = ''`
    }
    yield* sql`
      UPDATE item_content SET markdown = ${text}, word_count = ${text.split(/\s+/).filter(Boolean).length},
        content_hash = ${contentHash}, fetch_status = 'ok', fetch_error = NULL, fetched_at = ${now}
      WHERE item_id = ${job.itemId}
    `
  }).pipe(sql.withTransaction)
  yield* library.itemsChanged(job.userId, [job.itemId])
  yield* recheckRules(job.userId, job.itemId, "extracted")
  // A scan has no text of its own; AI reads it, then writes the summary and tags.
  yield* queueAi(job.userId, job.itemId, "pdf", text.trim().length < SCANNED_PDF_TEXT ? ["caption"] : undefined)
})

const fetchAttempts = 3
/** Links fetched at once, across every site. */
const fetchWorkers = 8
/** Links fetched at once from one site, so an import doesn't hammer it. */
const fetchesPerHost = 2
/** Snapshots taken at once. Each reads a page and up to a hundred and fifty images, styles and fonts. */
const snapshotWorkers = 2
const snapshotAttempts = 3
const aiAttempts = 8
const webhookAttempts = 6
/** A short pause between AI requests keeps a backfill under provider rate limits. */
const aiPause = "400 millis"

/** Runs the background workers for as long as the server runs. */
export const WorkerLive = Layer.effectDiscard(Effect.gen(function*() {
  const queues = yield* JobQueues
  const library = yield* Library
  const files = yield* Files
  const webhooks = yield* Webhooks
  const rules = yield* Rules
  const feeds = yield* Feeds

  // A permit count per site, dropped a minute after its last fetch.
  const sql = yield* SqlClient.SqlClient
  const hosts = yield* RcMap.make<string, Semaphore.Semaphore, never, never>({
    lookup: () => Semaphore.make(fetchesPerHost),
    idleTimeToLive: "1 minute"
  })
  const hostOf = (job: FetchLinkJob) =>
    sql<{ url: string | null }>`SELECT url FROM items WHERE id = ${job.itemId} AND user_id = ${job.userId}`.pipe(
      Effect.map(([row]) => {
        try {
          return row?.url == null ? undefined : new URL(row.url).host
        } catch {
          return undefined
        }
      }),
      Effect.orElseSucceed(() => undefined)
    )
  const fetchLimited = (job: FetchLinkJob, attempts: number) =>
    hostOf(job).pipe(
      Effect.flatMap((host) =>
        host === undefined
          ? fetchLink(job, attempts, fetchAttempts)
          : Effect.scoped(
            Effect.flatMap(RcMap.get(hosts, host), (permits) => Semaphore.withPermits(permits, 1)(fetchLink(job, attempts, fetchAttempts)))
          )
      )
    )

  const fetchWorker = queues.fetchLink.take((job, { attempts }) =>
    fetchLimited(job, attempts).pipe(
      Effect.catchDefect((defect) => Effect.logError("A link fetch crashed", defect).pipe(Effect.andThen(Effect.die(defect))))
    )
  ).pipe(
    Effect.catchCause((cause) => Effect.logDebug("Fetch will be retried", cause)),
    Effect.forever
  )

  const extractWorker = queues.extractFile.take((job) => extractFile(job)).pipe(
    Effect.catchCause((cause) => Effect.logWarning("File extraction will be retried", cause)),
    Effect.forever
  )

  const snapshotWorker = queues.snapshot.take((job, { attempts }) => takeSnapshot(job, attempts, snapshotAttempts)).pipe(
    Effect.catchCause((cause) => Effect.logDebug("Snapshot will be retried", cause)),
    Effect.forever
  )

  // One AI worker, so a library's backfill goes through one request at a time.
  const aiWorker = queues.ai.take((job, { attempts }) =>
    runAiJob(job, attempts, aiAttempts).pipe(Effect.andThen(Effect.sleep(aiPause)))
  ).pipe(
    // A failed attempt means the provider was busy; the queue retries it later with a growing delay.
    Effect.catchCause((cause) => Effect.logInfo("AI work will be retried", cause)),
    Effect.forever
  )

  const webhookWorker = queues.webhook.take((job, { attempts }) => webhooks.deliver(job, attempts >= webhookAttempts)).pipe(
    Effect.catchCause((cause) => Effect.logInfo("A webhook delivery will be retried", cause)),
    Effect.forever
  )

  // One at a time, so two checks of the same item never race to act on it.
  const rulesWorker = queues.rules.take((job) => rules.apply(job.userId, job.itemIds)).pipe(
    Effect.catchCause((cause) => Effect.logWarning("Rules will be checked again", cause)),
    Effect.forever
  )

  const backfillWorker = queues.backfill.take((job) => runBackfill(job)).pipe(
    Effect.catchCause((cause) => Effect.logWarning("AI backfill will be retried", cause)),
    Effect.forever
  )

  for (let n = 0; n < fetchWorkers; n++) yield* Effect.forkScoped(fetchWorker)
  for (let n = 0; n < snapshotWorkers; n++) yield* Effect.forkScoped(snapshotWorker)
  yield* Effect.forkScoped(aiWorker)
  yield* Effect.forkScoped(backfillWorker)
  yield* Effect.forkScoped(webhookWorker)
  yield* Effect.forkScoped(rulesWorker)
  yield* Effect.forkScoped(extractWorker)
  yield* Effect.forkScoped(
    files.purgeOrphans.pipe(
      Effect.catchCause((cause) => Effect.logError("Removing deleted files failed", cause)),
      Effect.repeat(Schedule.spaced("10 minutes"))
    )
  )
  // Reminders come due to the minute.
  yield* Effect.forkScoped(
    library.resurfaceDue.pipe(
      Effect.catchCause((cause) => Effect.logError("Bringing back reminded items failed", cause)),
      Effect.repeat(Schedule.spaced("1 minute"))
    )
  )
  // Each feed is checked about once an hour; a quarter-hour tick spreads them out.
  yield* Effect.forkScoped(
    feeds.checkDue.pipe(
      Effect.tap((count) => count > 0 ? Effect.logInfo(`Saved ${count} links from feeds`) : Effect.void),
      Effect.catchCause((cause) => Effect.logError("Checking feeds failed", cause)),
      Effect.delay("30 seconds"),
      Effect.repeat(Schedule.spaced("15 minutes"))
    )
  )
  // Links are checked a month apart, a few at a time with a pause, so no site sees a burst.
  yield* Effect.forkScoped(
    checkLinks({ pause: Effect.sleep("2 seconds") }).pipe(
      Effect.tap(({ broken }) => broken > 0 ? Effect.logInfo(`Found ${broken} broken links`) : Effect.void),
      Effect.catchCause((cause) => Effect.logError("Checking links failed", cause)),
      Effect.delay("2 minutes"),
      Effect.repeat(Schedule.spaced("30 minutes"))
    )
  )
  // Only when the admin turned it on; it checks at most once a day.
  yield* Effect.forkScoped(
    checkForUpdate().pipe(
      Effect.catchCause((cause) => Effect.logWarning("Couldn't check for a newer Aruvi", cause)),
      Effect.delay("5 minutes"),
      Effect.repeat(Schedule.spaced("6 hours"))
    )
  )
  // A copy of the database each day, checked hourly so a restart doesn't skip one.
  const keepBackups = yield* backupDays
  if (keepBackups > 0) {
    yield* Effect.forkScoped(
      dailyBackup(keepBackups).pipe(
        Effect.tap((file) => file === undefined ? Effect.void : Effect.logInfo(`Backed up the database to ${file}`)),
        Effect.catchCause((cause) => Effect.logError("The daily backup failed", cause)),
        Effect.delay("1 minute"),
        Effect.repeat(Schedule.spaced("1 hour"))
      )
    )
  }
  yield* Effect.forkScoped(
    library.purgeExpiredTrash.pipe(
      Effect.tap((count) => count > 0 ? Effect.logInfo(`Removed ${count} items from the trash after 30 days`) : Effect.void),
      Effect.catchCause((cause) => Effect.logError("Trash purge failed", cause)),
      Effect.repeat(Schedule.spaced("1 hour"))
    )
  )
}))
