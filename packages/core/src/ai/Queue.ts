import { Effect } from "effect"
import type { AiJob } from "../jobs/Jobs.ts"
import { Jobs } from "../jobs/Jobs.ts"
import { AiSettings } from "./AiSettings.ts"

/**
 * Queues the AI work an item needs after its content changed: a caption for
 * an image, else a summary, tags and embeddings. Does nothing without AI.
 */
export const queueAi = Effect.fn("AiWork.queue")(function*(userId: string, itemId: string, type: string, kinds?: ReadonlyArray<AiJob["kind"]>) {
  const ai = yield* (yield* AiSettings).effective(userId)
  if (ai === undefined) return
  const jobs = yield* Jobs
  const wanted = kinds ?? (type === "image" ? ["caption"] : ["enrich", "embed"])
  for (const kind of wanted) {
    if (kind === "caption" && !ai.jobs.captions) continue
    if (kind === "enrich" && !ai.jobs.summaries && !ai.jobs.tags) continue
    if (kind === "embed" && (!ai.jobs.embeddings || ai.embedding === null)) continue
    yield* jobs.ai({ userId, itemId, kind })
  }
})
