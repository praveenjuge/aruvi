import { Clock, Effect, Schema } from "effect"
import { Digest } from "effect/crypto"
import { SqlClient, type SqlError } from "effect/sql"
import { estimateTokens } from "../agents/ContextPack.ts"
import { decodeRows } from "../Database.ts"
import { ItemType } from "@aruvi/api/domain/Item"
import { Files } from "../files/Files.ts"
import type { AiJob, BackfillJob } from "../jobs/Jobs.ts"
import { Jobs } from "../jobs/Jobs.ts"
import { Library } from "../library/Library.ts"
import { UserSettings } from "../UserSettings.ts"
import { queueRules } from "../rules/Queue.ts"
import { Ai, type AiFailed } from "./Ai.ts"
import { AiSettings, type ResolvedAi } from "./AiSettings.ts"
import { WORKERS_AI_IMAGE } from "./WorkersAi.ts"
import { chunkText, replaceChunks } from "./Vectors.ts"

const encoder = new TextEncoder()

/** The hex SHA-256 of a text, for telling whether content changed. */
export const sha256 = Effect.fnUntraced(function*(text: string) {
  return yield* (yield* Digest.Digest).digestHex(Digest.sha256, encoder.encode(text))
})

const ContentRow = Schema.Struct({
  type: ItemType,
  title: Schema.String,
  url: Schema.NullOr(Schema.String),
  note: Schema.String,
  summary: Schema.NullOr(Schema.String),
  state: Schema.String,
  markdown: Schema.NullOr(Schema.String),
  file_id: Schema.NullOr(Schema.String),
  summarized_hash: Schema.NullOr(Schema.String),
  captioned_hash: Schema.NullOr(Schema.String),
  embedded_hash: Schema.NullOr(Schema.String)
})
type ContentRow = typeof ContentRow.Type
const decodeContentRows = decodeRows(ContentRow)

/** A PDF with less text than this is taken for a scan, and AI reads it. */
export const SCANNED_PDF_TEXT = 100
/** The largest image or PDF sent to the AI provider. */
const MAX_AI_FILE = 20 * 1024 * 1024

/** The text a summary and tags are written from: a note's own text, else the item's content. */
const enrichSource = (row: ContentRow) => (row.type === "note" ? row.note : row.markdown ?? "").trim()

/** Everything search should find an item by, for its embeddings. */
const embedSource = (row: ContentRow) =>
  [row.title, row.summary ?? "", row.note, row.markdown ?? ""].map((part) => part.trim()).filter((part) => part !== "").join("\n\n")

const loadRow = Effect.fnUntraced(function*(userId: string, itemId: string) {
  const sql = yield* SqlClient.SqlClient
  const [row] = yield* sql`
    SELECT i.type, i.title, i.url, i.note, i.summary, i.state, c.markdown, c.summarized_hash, c.captioned_hash,
      c.embedded_hash, f.id AS file_id
    FROM items i LEFT JOIN item_content c ON c.item_id = i.id LEFT JOIN files f ON f.item_id = i.id AND f.kind = 'original'
    WHERE i.id = ${itemId} AND i.user_id = ${userId}
  `.pipe(Effect.flatMap(decodeContentRows))
  return row
})

const caption = Effect.fnUntraced(function*(ai: ResolvedAi, job: AiJob, row: ContentRow) {
  if (!ai.jobs.captions || row.file_id === null) return
  // A PDF is read by AI only when it has no text of its own, such as a scan.
  if (row.type !== "image" && !(row.type === "pdf" && (row.markdown ?? "").trim().length < SCANNED_PDF_TEXT)) return
  // Cloudflare's models read images, but not PDFs.
  if (row.type === "pdf" && ai.provider === "workers-ai") return
  const hash = yield* sha256(`${ai.provider}|${ai.chatModel}|${row.file_id}`)
  if (row.captioned_hash === hash) return
  const files = yield* Files
  const image = yield* files.ofItem(job.userId, job.itemId)
  if (image === undefined || image.size > (ai.provider === "workers-ai" ? WORKERS_AI_IMAGE : MAX_AI_FILE)) return
  const result = yield* (yield* Ai).caption(ai, { mimeType: image.mimeType, bytes: yield* image.bytes })
  const markdown = [result.caption, result.text].filter((part) => part !== "").join("\n\n")
  const sql = yield* SqlClient.SqlClient
  const contentHash = yield* sha256(markdown)
  const now = yield* Clock.currentTimeMillis
  yield* sql`
    UPDATE item_content SET markdown = ${markdown}, word_count = ${markdown.split(/\s+/).filter(Boolean).length},
      content_hash = ${contentHash}, captioned_hash = ${hash}, fetch_status = 'ok', fetch_error = NULL, fetched_at = ${now}
    WHERE item_id = ${job.itemId}
  `
  yield* (yield* Ai).recordUsage(job.userId, "caption", result.tokens)
  yield* (yield* Library).itemsChanged(job.userId, [job.itemId])
  const jobs = yield* Jobs
  yield* jobs.ai({ ...job, kind: "enrich" })
  yield* jobs.ai({ ...job, kind: "embed" })
})

const enrich = Effect.fnUntraced(function*(ai: ResolvedAi, job: AiJob, row: ContentRow) {
  if (!ai.jobs.summaries && !ai.jobs.tags) return
  const text = enrichSource(row)
  if (text.length < 40) return
  const hash = yield* sha256(`${ai.provider}|${ai.chatModel}|${text}`)
  if (row.summarized_hash === hash) return
  const library = yield* Library
  const existingTags = (yield* library.listTags(job.userId)).map((tag) => tag.name)
  const settings = yield* (yield* UserSettings).get(job.userId)
  const input = { title: row.title, url: row.url, text, existingTags, instructions: settings.aiInstructions, existingTagsOnly: settings.aiExistingTagsOnly }
  const result = yield* (yield* Ai).enrich(ai, input, {
    summary: ai.jobs.summaries,
    tags: ai.jobs.tags
  })
  const sql = yield* SqlClient.SqlClient
  const now = yield* Clock.currentTimeMillis
  yield* Effect.gen(function*() {
    if (result.summary !== null) {
      yield* sql`UPDATE items SET summary = ${result.summary}, updated_at = ${now} WHERE id = ${job.itemId} AND user_id = ${job.userId}`
    }
    yield* sql`UPDATE item_content SET summarized_hash = ${hash}, tagged_hash = ${hash} WHERE item_id = ${job.itemId}`
  }).pipe(sql.withTransaction)
  if (result.tags.length > 0) {
    yield* library.addAiTags(job.userId, job.itemId, result.tags)
    // A rule may look for a tag AI just added.
    yield* queueRules(sql, yield* Jobs)(job.userId, [job.itemId], `tagged:${job.itemId}`)
  }
  yield* (yield* Ai).recordUsage(job.userId, "summary", result.tokens)
  yield* library.itemsChanged(job.userId, [job.itemId])
  // The summary is part of what search embeds.
  yield* (yield* Jobs).ai({ ...job, kind: "embed" })
})

const embed = Effect.fnUntraced(function*(ai: ResolvedAi, job: AiJob, row: ContentRow) {
  if (!ai.jobs.embeddings || ai.embedding === null) return
  const text = embedSource(row)
  if (text === "") return
  const { model, dimensions } = ai.embedding
  const hash = yield* sha256(`${ai.embedding.provider}|${model}|${dimensions}|${text}`)
  if (row.embedded_hash === hash) return
  // Later passages carry the title too, so each one says what it's part of.
  const passages = chunkText(text).map((passage, index) => index === 0 || row.title === "" ? passage : `${row.title}\n\n${passage}`)
  const vectors = yield* (yield* Ai).embed(ai, passages)
  const sql = yield* SqlClient.SqlClient
  yield* Effect.gen(function*() {
    yield* replaceChunks({ userId: job.userId, itemId: job.itemId, model, vectors })
    yield* sql`UPDATE item_content SET embedded_hash = ${hash} WHERE item_id = ${job.itemId}`
  }).pipe(sql.withTransaction)
  yield* (yield* Ai).recordUsage(job.userId, "embedding", estimateTokens(passages.join("")))
  // Open item pages refresh their related items.
  yield* (yield* Library).itemsChanged(job.userId, [job.itemId])
})

/**
 * Runs one AI job. Every step checks a content hash first, so running a job
 * twice, or after nothing changed, costs nothing. Rate limits and outages
 * fail the job so the queue retries it later; other errors are logged.
 */
export const runAiJob = Effect.fn("AiWork.run")(function*(job: AiJob, attempt: number, maxAttempts: number) {
  const ai = yield* (yield* AiSettings).resolved
  if (ai === undefined) return
  const row = yield* loadRow(job.userId, job.itemId)
  if (row === undefined || row.state === "trashed") return
  const step: Effect.Effect<void, AiFailed | SqlError.SqlError, Ai | Digest.Digest | Files | Jobs | Library | SqlClient.SqlClient | UserSettings> =
    job.kind === "caption" ? caption(ai, job, row) : job.kind === "enrich" ? enrich(ai, job, row) : embed(ai, job, row)
  yield* step.pipe(
    Effect.catchTag("AiFailed", (error: AiFailed) =>
      error.retryable && attempt < maxAttempts
        ? Effect.fail(error)
        : Effect.logWarning(`AI ${job.kind} skipped for an item: ${error.message}`)
    )
  )
})

/** Queues AI work for a whole library. Items that are already done are skipped by their hashes. */
export const runBackfill = Effect.fn("AiWork.backfill")(function*(job: BackfillJob) {
  const sql = yield* SqlClient.SqlClient
  const jobs = yield* Jobs
  const rows = yield* sql<{ id: string; type: string }>`
    SELECT id, type FROM items WHERE user_id = ${job.userId} AND state != 'trashed' ORDER BY saved_at DESC
  `
  for (const row of rows) {
    // A PDF's caption job reads it only when it's a scan with no text.
    if (row.type === "image" || row.type === "pdf") yield* jobs.ai({ userId: job.userId, itemId: row.id, kind: "caption" })
    if (row.type !== "image") {
      yield* jobs.ai({ userId: job.userId, itemId: row.id, kind: "enrich" })
      yield* jobs.ai({ userId: job.userId, itemId: row.id, kind: "embed" })
    }
  }
  yield* Effect.logInfo(`Queued AI work for ${rows.length} items`)
})
