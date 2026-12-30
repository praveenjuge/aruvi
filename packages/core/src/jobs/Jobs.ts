import { Clock, Context, Effect, Layer, Schedule, Schema } from "effect"
import { PersistedQueue } from "effect/persistence"

export const FetchLinkJob = Schema.Struct({ itemId: Schema.String })
export type FetchLinkJob = typeof FetchLinkJob.Type

export const SnapshotJob = Schema.Struct({ itemId: Schema.String })
export type SnapshotJob = typeof SnapshotJob.Type

export const ExtractFileJob = Schema.Struct({ itemId: Schema.String })
export type ExtractFileJob = typeof ExtractFileJob.Type

export const AiJob = Schema.Struct({
  itemId: Schema.String,
  kind: Schema.Literals(["caption", "enrich", "embed"])
})
export type AiJob = typeof AiJob.Type

export const BackfillJob = Schema.Struct({ at: Schema.Finite })
export type BackfillJob = typeof BackfillJob.Type

export const WebhookJob = Schema.Struct({
  webhookId: Schema.String,
  activityId: Schema.String,
  event: Schema.Literals(["change", "undo", "redo"])
})
export type WebhookJob = typeof WebhookJob.Type

export const RulesJob = Schema.Struct({ itemIds: Schema.Array(Schema.String) })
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
        extractFile: yield* PersistedQueue.make({ name: "extract-file", schema: ExtractFileJob, maxAttempts: 3 }),
        snapshot: yield* PersistedQueue.make({ name: "snapshot", schema: SnapshotJob, maxAttempts: 3 }),
        ai: yield* PersistedQueue.make({
          name: "ai",
          schema: AiJob,
          maxAttempts: 8,
          retrySchedule: Schedule.min([Schedule.exponential("15 seconds"), Schedule.spaced("30 minutes")])
        }),
        backfill: yield* PersistedQueue.make({ name: "backfill", schema: BackfillJob, maxAttempts: 3 }),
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

export class Jobs extends Context.Service<Jobs, {
  readonly fetchLink: (job: FetchLinkJob) => Effect.Effect<void>
  readonly extractFile: (job: ExtractFileJob) => Effect.Effect<void>
  readonly snapshot: (job: SnapshotJob) => Effect.Effect<void>
  readonly ai: (job: AiJob) => Effect.Effect<void>
  readonly backfill: Effect.Effect<void>
  readonly webhook: (job: WebhookJob) => Effect.Effect<void>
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
        backfill:
          Clock.currentTimeMillis.pipe(
            Effect.flatMap((at) => queues.backfill.offer({ at }, { id: "backfill", deduplicate: "untilExecuted" })),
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
