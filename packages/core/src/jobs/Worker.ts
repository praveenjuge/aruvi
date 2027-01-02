import { oneLine } from "@aruvi/api/text"
import { Clock, Context, Effect, FiberMap, Layer, RcMap, Schema, Semaphore } from "effect"
import { runAiJob, runBackfill } from "../ai/AiWork.ts"
import { queueAi } from "../ai/Queue.ts"
import { WorkersAi } from "../ai/WorkersAi.ts"
import { SqlClient } from "effect/sql"
import { decodeRows } from "../Database.ts"
import { FetchStatus, ItemType } from "@aruvi/api/domain/Item"
import { decodeHtml, extractPage, forwardsTo } from "../extract/Extract.ts"
import { extractPdf } from "../extract/Pdf.ts"
import { Files } from "../files/Files.ts"
import { FetchFailed, type FetchOptions, SafeFetch } from "../extract/SafeFetch.ts"
import { extractSite } from "../extract/Sites.ts"
import { waybackCopy } from "../extract/Wayback.ts"
import { Webhooks } from "../hooks/Webhooks.ts"
import { Library } from "../library/Library.ts"
import { queueRules } from "../rules/Queue.ts"
import { Rules } from "../rules/Rules.ts"
import { keepForSnapshot, takeSnapshot } from "../snapshot/Snapshot.ts"
import { WriteQuota } from "../WriteQuota.ts"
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

const maxForwards = 3

export const recheckRules = Effect.fnUntraced(function*(itemId: string, stage: string) {
  yield* queueRules(yield* SqlClient.SqlClient, yield* Jobs)([itemId], `${stage}:${itemId}`)
})

export const fetchLink = Effect.fn("Worker.fetchLink")(function*(job: FetchLinkJob, attempt: number, maxAttempts: number) {
  const sql = yield* SqlClient.SqlClient
  const fetcher = yield* SafeFetch
  const library = yield* Library
  const files = yield* Files
  const [item] = yield* sql`
    SELECT i.url, i.type, i.title, i.created_at, c.fetch_status, c.page_html, c.fetch_via
    FROM items i JOIN item_content c ON c.item_id = i.id
    WHERE i.id = ${job.itemId}
  `.pipe(Effect.flatMap(decodeLinkRows))
  if (item === undefined || item.url === null || item.type !== "link" || item.fetch_status === "ok") return
  const url = item.url
  const wayback = item.fetch_via === "wayback"

  const fail = (message: string) =>
    Clock.currentTimeMillis.pipe(
      Effect.flatMap((now) =>
        sql`UPDATE item_content SET fetch_status = 'failed', fetch_error = ${message}, fetched_at = ${now},
          page_html = NULL, fetch_via = NULL WHERE item_id = ${job.itemId}`
      ),
      Effect.andThen(library.itemsChanged([job.itemId], { reworded: false }))
    )

  const readFailed = Effect.mapError(() => new FetchFailed({ message: "The page couldn't be read.", retryable: false }))

  if (item.page_html !== null) {
    const fromHtml = yield* extractPage(item.page_html, url, { videoFetch: fetcher.videoFetch }).pipe(readFailed, Effect.result)
    if (fromHtml._tag === "Success" && (fromHtml.success.markdown !== "" || fromHtml.success.title !== "")) {
      return yield* store(job, fromHtml.success, { archiveUrl: null, live: true })
    }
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

  const keepFile: FetchOptions["keepFile"] = (stream) =>
    files.add(stream).pipe(
      Effect.catchTag(["BadRequest", "StorageError"], (error) => Effect.fail(new FetchFailed({ message: error.message, retryable: error._tag === "StorageError" })))
    )
  const fetchPage = Effect.gen(function*() {
    let address = url
    for (let forwards = 0; forwards <= maxForwards; forwards++) {
      const page = yield* fetcher.get(address, { keepFile })
      if (page.file !== undefined) {
        return { page, extracted: undefined }
      }
      if (!/html|xml/i.test(page.contentType) && page.contentType !== "") {
        return yield* new FetchFailed({ message: "That address isn't a web page Aruvi can read.", retryable: false })
      }
      const html = decodeHtml(page.body, page.contentType)
      const next = forwardsTo(html, page.url)
      if (next === null) return { page, extracted: yield* extractPage(html, page.url, { videoFetch: fetcher.videoFetch }).pipe(readFailed) }
      address = next
    }
    return yield* new FetchFailed({ message: "The page redirected too many times.", retryable: false })
  })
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

  if (outcome._tag === "Success" && outcome.success.extracted === undefined && outcome.success.page?.file !== undefined) {
    const attached = yield* files.attachToLink(job.itemId, outcome.success.page.file, outcome.success.page.url).pipe(Effect.result)
    if (attached._tag === "Failure") return yield* fail(attached.failure.message)
    yield* sql`UPDATE item_content SET fetch_status = 'pending', fetch_error = NULL WHERE item_id = ${job.itemId}`
    return yield* library.itemsChanged([job.itemId])
  }

  if (outcome._tag === "Failure") {
    const error = outcome.failure
    if (error.retryable && attempt < maxAttempts) return yield* error
    return yield* fail(error.message)
  }
  const extracted = outcome.success.extracted!
  if (extracted.markdown === "" && extracted.title === "") return yield* fail("The page had no text Aruvi could read.")

  if (outcome.success.page !== undefined) yield* keepForSnapshot(job.itemId, outcome.success.page)
  yield* store(job, extracted, { archiveUrl: null, live: true })
})

const store = Effect.fnUntraced(function*(
  job: FetchLinkJob,
  extracted: Effect.Success<ReturnType<typeof extractPage>>,
  options: { readonly archiveUrl: string | null; readonly live: boolean }
) {
  const sql = yield* SqlClient.SqlClient
  const library = yield* Library
  const now = yield* Clock.currentTimeMillis
  yield* Effect.gen(function*() {
    yield* sql`
      UPDATE items SET
        title = CASE WHEN title = '' THEN ${oneLine(extracted.title)} ELSE title END,
        preview_image_url = COALESCE(${extracted.imageUrl}, preview_image_url),
        favicon_url = COALESCE(${extracted.faviconUrl}, favicon_url),
        site_name = COALESCE(${extracted.siteName === null ? null : oneLine(extracted.siteName)}, site_name),
        updated_at = ${now}
      WHERE id = ${job.itemId}
    `
    yield* sql`
      UPDATE item_content SET markdown = ${extracted.markdown}, word_count = ${extracted.wordCount},
        fetch_status = 'ok', fetch_error = NULL, fetched_at = ${now},
        page_html = NULL, fetch_via = NULL, archive_url = ${options.archiveUrl}
      WHERE item_id = ${job.itemId}
    `
    if (options.live) {
      yield* sql`UPDATE item_content SET link_checked_at = ${now}, link_failures = 0, broken_at = NULL WHERE item_id = ${job.itemId}`
    }
  }).pipe(sql.withTransaction)
  yield* library.itemsChanged([job.itemId])
  yield* recheckRules(job.itemId, "fetched")
  yield* queueAi(job.itemId, "link")
  if (options.live) yield* (yield* Jobs).snapshot(job)
})

export const extractFile = Effect.fn("Worker.extractFile")(function*(job: ExtractFileJob) {
  const sql = yield* SqlClient.SqlClient
  const files = yield* Files
  const library = yield* Library
  const file = yield* files.ofItem(job.itemId)
  if (file === undefined) return
  if (file.mimeType !== "application/pdf") {
    yield* sql`UPDATE item_content SET fetch_status = 'skipped', fetch_error = NULL WHERE item_id = ${job.itemId} AND fetch_status = 'pending'`
    yield* library.itemsChanged([job.itemId], { reworded: false })
    return yield* queueAi(job.itemId, "image")
  }
  const result = yield* extractPdf(yield* file.bytes).pipe(Effect.option)
  const now = yield* Clock.currentTimeMillis
  if (result._tag === "None") {
    yield* sql`UPDATE item_content SET fetch_status = 'failed', fetch_error = 'The PDF couldn''t be read.', fetched_at = ${now} WHERE item_id = ${job.itemId}`
    return yield* library.itemsChanged([job.itemId], { reworded: false })
  }
  const { text, title } = result.value
  yield* Effect.gen(function*() {
    if (title !== null) {
      yield* sql`UPDATE items SET title = ${oneLine(title)}, updated_at = ${now} WHERE id = ${job.itemId} AND title = ''`
    }
    yield* sql`
      UPDATE item_content SET markdown = ${text}, word_count = ${text.split(/\s+/).filter(Boolean).length},
        fetch_status = 'ok', fetch_error = NULL, fetched_at = ${now}
      WHERE item_id = ${job.itemId}
    `
  }).pipe(sql.withTransaction)
  yield* library.itemsChanged([job.itemId])
  yield* recheckRules(job.itemId, "extracted")
  yield* queueAi(job.itemId, "pdf")
})

const fetchAttempts = 3
const fetchWorkers = 8
const fetchesPerHost = 2
const snapshotWorkers = 2
const snapshotAttempts = 3
const aiAttempts = 8
const webhookAttempts = 6
const aiWorkers = 8
/** Summaries and captions at once. With the pause, they stay under Cloudflare's 300 requests a minute. */
const aiChats = 4
const aiPause = "400 millis"

export class Workers extends Context.Service<Workers, {
  readonly start: Effect.Effect<void>
  readonly stop: Effect.Effect<void>
}>()("aruvi/Workers") {
  static readonly layer = Layer.effect(Workers, Effect.gen(function*() {
    const queues = yield* JobQueues
    const webhooks = yield* Webhooks
    const rules = yield* Rules

    const sql = yield* SqlClient.SqlClient
    const hosts = yield* RcMap.make<string, Semaphore.Semaphore, never, never>({
      lookup: () => Semaphore.make(fetchesPerHost),
      idleTimeToLive: "1 minute"
    })
    const hostOf = (job: FetchLinkJob) =>
      sql<{ url: string | null }>`SELECT url FROM items WHERE id = ${job.itemId}`.pipe(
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

    const quota = yield* WriteQuota
    const workersAi = yield* WorkersAi
    const roomToWrite = () => quota.left() > 0
    const roomForAi = () => roomToWrite() && workersAi.pausedUntil() === undefined

    const fetchWorker = queues.fetchLink.take((job, { attempts }) =>
      fetchLimited(job, attempts).pipe(
        Effect.catchDefect((defect) => Effect.logError("A link fetch crashed", defect).pipe(Effect.andThen(Effect.die(defect))))
      )
    ).pipe(Effect.catchCause((cause) => Effect.logDebug("Fetch will be retried", cause)))

    const extractWorker = queues.extractFile.take((job) => extractFile(job)).pipe(
      Effect.catchCause((cause) => Effect.logWarning("File extraction will be retried", cause))
    )

    const snapshotWorker = queues.snapshot.take((job, { attempts }) => takeSnapshot(job, attempts, snapshotAttempts)).pipe(
      Effect.catchCause((cause) => Effect.logDebug("Snapshot will be retried", cause))
    )

    // An item's jobs go one after the other: its summary is part of what's embedded.
    const items = yield* RcMap.make<string, Semaphore.Semaphore, never, never>({ lookup: () => Semaphore.make(1) })
    const chats = yield* Semaphore.make(aiChats)
    const aiWorker = queues.ai.take((job, { attempts }) => {
      const run = runAiJob(job, attempts, aiAttempts)
      return Effect.scoped(Effect.flatMap(RcMap.get(items, job.itemId), (turn) =>
        Semaphore.withPermits(turn, 1)(
          job.kind === "embed" ? run : Semaphore.withPermits(chats, 1)(Effect.andThen(run, Effect.sleep(aiPause)))
        )))
    }).pipe(
      Effect.catchCause((cause) => Effect.logInfo("AI work will be retried", cause))
    )

    const webhookWorker = queues.webhook.take((job, { attempts }) => webhooks.deliver(job, attempts >= webhookAttempts)).pipe(
      Effect.catchCause((cause) => Effect.logInfo("A webhook delivery will be retried", cause))
    )

    const rulesWorker = queues.rules.take((job) => rules.apply(job.itemIds)).pipe(
      Effect.catchCause((cause) => Effect.logWarning("Rules will be checked again", cause))
    )

    const backfillWorker = queues.backfill.take(() => runBackfill).pipe(
      Effect.catchCause((cause) => Effect.logWarning("AI backfill will be retried", cause))
    )

    const taking = <R>(work: Effect.Effect<void, never, R>, room = roomToWrite) => Effect.whileLoop({ while: room, body: () => work, step: () => {} })
    const taken = {
      ai: taking(aiWorker, roomForAi),
      backfill: taking(backfillWorker),
      webhook: taking(webhookWorker),
      rules: taking(rulesWorker),
      extract: taking(extractWorker),
      fetch: taking(fetchWorker),
      snapshot: taking(snapshotWorker)
    }
    type Services = Effect.Services<(typeof taken)[keyof typeof taken]>
    const workers: ReadonlyArray<Effect.Effect<void, never, Services>> = [
      // One for rules, so two checks of the same item never race to act on it.
      taken.rules, taken.backfill, taken.webhook, taken.extract,
      ...Array.from({ length: aiWorkers }, () => taken.ai),
      ...Array.from({ length: fetchWorkers }, () => taken.fetch),
      ...Array.from({ length: snapshotWorkers }, () => taken.snapshot)
    ]
    const services = yield* Effect.context<Services>()
    const working = yield* FiberMap.make<number>()
    return Workers.of({
      start: Effect.forEach(workers, (worker, n) => FiberMap.run(working, n, worker, { onlyIfMissing: true }), { discard: true }).pipe(
        Effect.provideContext(services)
      ),
      stop: FiberMap.clear(working)
    })
  }))
}
