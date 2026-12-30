import { Effect } from "effect"
import type { SqlClient } from "effect/sql"
import type { Jobs, WebhookJob } from "../jobs/Jobs.ts"

export const queueWebhooks = (sql: SqlClient.SqlClient, jobs: Jobs["Service"]) =>
(activityId: string, event: WebhookJob["event"]) =>
  sql<{ id: string }>`SELECT id FROM webhooks`.pipe(
    Effect.flatMap((rows) => Effect.forEach(rows, ({ id }) => jobs.webhook({ webhookId: id, activityId, event }), { discard: true })),
    Effect.catchCause((cause) => Effect.logWarning("Webhooks couldn't be queued", cause))
  )
