import { Effect } from "effect"
import type { AiJob } from "../jobs/Jobs.ts"
import { Jobs } from "../jobs/Jobs.ts"
import { LibraryTerms } from "../Terms.ts"

export const queueAi = Effect.fn("AiWork.queue")(function*(itemId: string, type: string, kinds?: ReadonlyArray<AiJob["kind"]>) {
  const running = (yield* LibraryTerms).current().ai
  if (running === null) return
  const jobs = yield* Jobs
  const wanted = kinds ?? (type === "image" ? ["caption"] : ["enrich", "embed"])
  for (const kind of wanted) {
    if (kind === "caption" && !running.captions) continue
    if (kind === "enrich" && !running.summaries && !running.tags) continue
    if (kind === "embed" && !running.embeddings) continue
    yield* jobs.ai({ itemId, kind })
  }
})
