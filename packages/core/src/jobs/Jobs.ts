import { Context, Effect, Layer, Schema } from "effect"
import { PersistedQueue } from "effect/persistence"

export const FetchLinkJob = Schema.Struct({ userId: Schema.String, itemId: Schema.String })
export type FetchLinkJob = typeof FetchLinkJob.Type

export const ExtractFileJob = Schema.Struct({ userId: Schema.String, itemId: Schema.String })
export type ExtractFileJob = typeof ExtractFileJob.Type

/** The queues background work goes through. Workers take from them in `jobs/Worker.ts`. */
export class JobQueues extends Context.Service<JobQueues, {
  readonly fetchLink: PersistedQueue.PersistedQueue<FetchLinkJob>
  readonly extractFile: PersistedQueue.PersistedQueue<ExtractFileJob>
}>()("aruvi/JobQueues") {
  static readonly layer = Layer.effect(
    JobQueues,
    Effect.gen(function*() {
      return JobQueues.of({
        fetchLink: yield* PersistedQueue.make({ name: "fetch-link", schema: FetchLinkJob, maxAttempts: 3 }),
        extractFile: yield* PersistedQueue.make({ name: "extract-file", schema: ExtractFileJob, maxAttempts: 3 })
      })
    })
  )
}

/** Offers that collapse while the same job is still waiting, so repeats are cheap. */
export class Jobs extends Context.Service<Jobs, {
  readonly fetchLink: (job: FetchLinkJob) => Effect.Effect<void>
  readonly extractFile: (job: ExtractFileJob) => Effect.Effect<void>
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
          )
      })
    })
  ).pipe(Layer.provideMerge(JobQueues.layer))
}
