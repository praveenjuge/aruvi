import { Effect } from "effect"
import type { SqlClient } from "effect/sql"
import type { Jobs, WebhookJob } from "../jobs/Jobs.ts"

/**
 * Queues a logged change for each of a person's webhooks. It runs after the
 * change commits; a person with no webhooks costs one indexed lookup.
 */
export const queueWebhooks = (sql: SqlClient.SqlClient, jobs: Jobs["Service"]) =>
(userId: string, activityId: string, event: WebhookJob["event"]) =>
  sql<{ id: string }>`SELECT id FROM webhooks WHERE user_id = ${userId}`.pipe(
    Effect.flatMap((rows) => Effect.forEach(rows, ({ id }) => jobs.webhook({ userId, webhookId: id, activityId, event }), { discard: true })),
    Effect.catchCause((cause) => Effect.logWarning("Webhooks couldn't be queued", cause))
  )
