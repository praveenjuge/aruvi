import { Layer } from "effect"
import { PersistedQueue } from "effect/persistence"

/**
 * Durable job queues stored in the same SQLite file. Completed jobs are kept
 * for a week so de-duplication holds across replays; failed jobs stay as the
 * dead-letter record.
 */
export const JobQueueLive = Layer.mergeAll(
  PersistedQueue.layer,
  PersistedQueue.layerCleanup({ timeToLive: "7 days" })
).pipe(
  Layer.provide(PersistedQueue.layerStoreSql({ pollInterval: "1 second" }))
)
