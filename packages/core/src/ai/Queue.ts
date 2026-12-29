import { Effect } from "effect"
import type { AiJob } from "../jobs/Jobs.ts"
import { Jobs } from "../jobs/Jobs.ts"
import { AiSettings } from "./AiSettings.ts"

/**
 * Queues the AI work an item needs after its content changed: a caption for
 * an image, else a summary, tags and embeddings. Does nothing while AI is off.
 */
export const queueAi = Effect.fn("AiWork.queue")(function*(userId: string, itemId: string, type: string, kinds?: ReadonlyArray<AiJob["kind"]>) {
  const running = yield* (yield* AiSettings).running
  if (running === undefined) return
  const jobs = yield* Jobs
  const wanted = kinds ?? (type === "image" ? ["caption"] : ["enrich", "embed"])
  for (const kind of wanted) {
    if (kind === "caption" && !running.captions) continue
    if (kind === "enrich" && !running.summaries && !running.tags) continue
    if (kind === "embed" && !running.embeddings) continue
    yield* jobs.ai({ userId, itemId, kind })
  }
})
