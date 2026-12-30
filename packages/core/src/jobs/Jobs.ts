import { Clock, Context, Effect, Layer, Schedule, Schema } from "effect"
import { PersistedQueue } from "effect/persistence"

export const FetchLinkJob = Schema.Struct({ userId: Schema.String, itemId: Schema.String })
export type FetchLinkJob = typeof FetchLinkJob.Type

/** Keeps a self-contained copy of a link's page, after its text is read. */
export const SnapshotJob = Schema.Struct({ userId: Schema.String, itemId: Schema.String })
export type SnapshotJob = typeof SnapshotJob.Type

export const ExtractFileJob = Schema.Struct({ userId: Schema.String, itemId: Schema.String })
export type ExtractFileJob = typeof ExtractFileJob.Type

/** AI work on one item: a caption for an image, a summary and tags, or embeddings. */
export const AiJob = Schema.Struct({
  userId: Schema.String,
  itemId: Schema.String,
  kind: Schema.Literals(["caption", "enrich", "embed"])
})
export type AiJob = typeof AiJob.Type

/** Queues AI work for every item in a library, after AI is switched on or changed. */
export const BackfillJob = Schema.Struct({ userId: Schema.String, at: Schema.Finite })
export type BackfillJob = typeof BackfillJob.Type

/** Sends one change to one webhook. A retry sends the same delivery id, so receivers can skip repeats. */
export const WebhookJob = Schema.Struct({
  userId: Schema.String,
  webhookId: Schema.String,
  activityId: Schema.String,
  event: Schema.Literals(["change", "undo", "redo"])
})
export type WebhookJob = typeof WebhookJob.Type

/** Checks items against a person's rules. Each rule acts on an item once, so running it again does nothing. */
export const RulesJob = Schema.Struct({ userId: Schema.String, itemIds: Schema.Array(Schema.String) })
export type RulesJob = typeof RulesJob.Type

/**
 * Durable job queues stored in the same SQLite file. Completed jobs are kept
 * for a week so de-duplication holds across replays; failed jobs stay as the
 * dead-letter record.
 */
export const JobQueueLive = Layer.mergeAll(
  PersistedQueue.layer,
  PersistedQueue.layerCleanup({ timeToLive: "7 days" })
).pipe(
  // New jobs wake the workers at once; looking is only for retries, whose time has come.
  Layer.provide(PersistedQueue.layerStoreSql({ pollInterval: "5 seconds" }))
)

const outages = Schedule.min([Schedule.exponential("15 seconds"), Schedule.spaced("30 minutes")])

/** The queues background work goes through. Workers take from them in `jobs/Worker.ts`. */
export class JobQueues extends Context.Service<JobQueues, {
  readonly fetchLink: PersistedQueue.PersistedQueue<FetchLinkJob>
  readonly extractFile: PersistedQueue.PersistedQueue<ExtractFileJob>
  readonly snapshot: PersistedQueue.PersistedQueue<SnapshotJob>
  readonly ai: PersistedQueue.PersistedQueue<AiJob>
  readonly backfill: PersistedQueue.PersistedQueue<BackfillJob>
  readonly webhook: PersistedQueue.PersistedQueue<WebhookJob>
  readonly rules: PersistedQueue.PersistedQueue<RulesJob>
}>()("aruvi/JobQueues") {
  static readonly layer = Layer.effect(
    JobQueues,
    Effect.gen(function*() {
      return JobQueues.of({
        fetchLink: yield* PersistedQueue.make({ name: "fetch-link", schema: FetchLinkJob, maxAttempts: 3 }),
        // Cloudflare reads PDFs, so its outages are waited out like those of its AI.
        extractFile: yield* PersistedQueue.make({ name: "extract-file", schema: ExtractFileJob, maxAttempts: 8, retrySchedule: outages }),
        snapshot: yield* PersistedQueue.make({ name: "snapshot", schema: SnapshotJob, maxAttempts: 3 }),
        // Rate limits and outages retry with a growing delay, up to about half an hour.
        ai: yield* PersistedQueue.make({
          name: "ai",
          schema: AiJob,
          maxAttempts: 8,
          retrySchedule: outages
        }),
        backfill: yield* PersistedQueue.make({ name: "backfill", schema: BackfillJob, maxAttempts: 3 }),
        // A receiver that's down gets a few more tries over about an hour.
        webhook: yield* PersistedQueue.make({
          name: "webhook",
          schema: WebhookJob,
          maxAttempts: 6,
          retrySchedule: Schedule.min([Schedule.exponential("30 seconds"), Schedule.spaced("30 minutes")])
        }),
        rules: yield* PersistedQueue.make({ name: "rules", schema: RulesJob, maxAttempts: 3 })
      })
    })
  )
}

/** Offers that collapse while the same job is still waiting, so repeats are cheap. */
export class Jobs extends Context.Service<Jobs, {
  readonly fetchLink: (job: FetchLinkJob) => Effect.Effect<void>
  readonly extractFile: (job: ExtractFileJob) => Effect.Effect<void>
  readonly snapshot: (job: SnapshotJob) => Effect.Effect<void>
  readonly ai: (job: AiJob) => Effect.Effect<void>
  readonly backfill: (userId: string) => Effect.Effect<void>
  readonly webhook: (job: WebhookJob) => Effect.Effect<void>
  /** `key` names the check, such as the change that saved the items, so a repeat collapses. */
  readonly rules: (job: RulesJob, key: string) => Effect.Effect<void>
}>()("aruvi/Jobs") {
  static readonly layer = Layer.effect(
    Jobs,
    Effect.gen(function*() {
      const queues = yield* JobQueues
      return Jobs.of({
        fetchLink: (job) =>
          queues.fetchLink.offer(job, { id: `fetch:${job.itemId}`, deduplicate: "untilExecuted" }).pipe(
            Effect.asVoid,
            Effect.orDie
          ),
        extractFile: (job) =>
          queues.extractFile.offer(job, { id: `extract:${job.itemId}`, deduplicate: "untilExecuted" }).pipe(
            Effect.asVoid,
            Effect.orDie
          ),
        snapshot: (job) =>
          queues.snapshot.offer(job, { id: `snapshot:${job.itemId}`, deduplicate: "untilExecuted" }).pipe(
            Effect.asVoid,
            Effect.orDie
          ),
        ai: (job) =>
          queues.ai.offer(job, { id: `${job.kind}:${job.itemId}`, deduplicate: "untilExecuted" }).pipe(Effect.asVoid, Effect.orDie),
        backfill: (userId) =>
          Clock.currentTimeMillis.pipe(
            Effect.flatMap((at) => queues.backfill.offer({ userId, at }, { id: `backfill:${userId}`, deduplicate: "untilExecuted" })),
            Effect.asVoid,
            Effect.orDie
          ),
        webhook: (job) =>
          queues.webhook.offer(job, { id: `webhook:${job.webhookId}:${job.activityId}:${job.event}`, deduplicate: "untilExecuted" }).pipe(
            Effect.asVoid,
            Effect.orDie
          ),
        rules: (job, key) =>
          queues.rules.offer(job, { id: `rules:${key}`, deduplicate: "untilExecuted" }).pipe(Effect.asVoid, Effect.orDie)
      })
    })
  ).pipe(Layer.provideMerge(JobQueues.layer))
}
