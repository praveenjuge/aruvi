import type { Webhook, WebhookDelivery } from "@aruvi/api/domain/Access"
import { BadRequest, NotFound } from "@aruvi/api/Errors"
import { Clock, Context, Effect, Layer, Schema } from "effect"
import { Base64Url, Hex } from "effect/encoding"
import { Mac, SecureRandom } from "effect/crypto"
import { SqlClient } from "effect/sql"
import { decodeRows, inList, newId } from "../Database.ts"
import { SafeFetch } from "../extract/SafeFetch.ts"
import { Jobs, type WebhookJob } from "../jobs/Jobs.ts"
import { queueWebhooks } from "./Queue.ts"

const MAX_WEBHOOKS = 10
/** Items a delivery describes; the rest are only counted in the summary. */
const MAX_ITEMS = 50

const WebhookRow = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  created_at: Schema.Finite,
  last_at: Schema.NullOr(Schema.Finite),
  last_status: Schema.NullOr(Schema.Finite),
  last_error: Schema.NullOr(Schema.String)
})
const decodeWebhookRows = decodeRows(WebhookRow)
const decodeSecrets = decodeRows(Schema.Struct({ url: Schema.String, secret: Schema.String }))

const ActivityRow = Schema.Struct({
  id: Schema.String,
  actor_kind: Schema.Literals(["person", "agent", "system"]),
  client_name: Schema.NullOr(Schema.String),
  action: Schema.String,
  summary: Schema.String,
  reason: Schema.NullOr(Schema.String),
  item_ids: Schema.fromJsonString(Schema.Array(Schema.String)),
  created_at: Schema.Finite
})
const decodeActivityRows = decodeRows(ActivityRow)
const decodeItemRows = decodeRows(Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  title: Schema.String,
  url: Schema.NullOr(Schema.String),
  state: Schema.String
}))

const toWebhook = (row: typeof WebhookRow.Type): Webhook => ({
  id: row.id,
  url: row.url,
  createdAt: row.created_at,
  lastAt: row.last_at,
  lastStatus: row.last_status,
  lastError: row.last_error
})

const encoder = new TextEncoder()

/** `sha256=` and the HMAC-SHA256 of the body with the webhook's secret, in hex. */
export const signBody = Effect.fnUntraced(function*(secret: string, body: string) {
  const mac = yield* Mac.Mac
  const key = yield* Mac.key(Mac.hmacSha256, encoder.encode(secret))
  return `sha256=${Hex.encode(yield* mac.sign(key, encoder.encode(body)))}`
})

const checkUrl = (input: string) => {
  try {
    const url = new URL(input.trim())
    if (url.protocol === "https:" || url.protocol === "http:") return url.toString()
  } catch {
    // Not a URL.
  }
  return undefined
}

/**
 * Addresses that hear about every change to a library: a signed JSON POST per
 * change, undo and redo, sent from the job queue so a receiver that's down
 * gets it later. A retry sends the same delivery id.
 */
export class Webhooks extends Context.Service<Webhooks, {
  readonly list: (userId: string) => Effect.Effect<ReadonlyArray<Webhook>>
  readonly create: (userId: string, url: string) => Effect.Effect<{ webhook: Webhook; secret: string }, BadRequest>
  readonly remove: (userId: string, id: string) => Effect.Effect<void, NotFound>
  /** Sends a test delivery now and answers with how it went. */
  readonly test: (userId: string, id: string) => Effect.Effect<Webhook, NotFound>
  /** Queues a change for every webhook the person has. Cheap when they have none. */
  readonly queue: (userId: string, activityId: string, event: WebhookJob["event"]) => Effect.Effect<void>
  /** Runs one queued delivery. Fails when the receiver should be tried again. */
  readonly deliver: (job: WebhookJob, lastAttempt: boolean) => Effect.Effect<void, DeliveryFailed>
}>()("aruvi/Webhooks") {
  static readonly layer = Layer.effect(
    Webhooks,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const fetcher = yield* SafeFetch
      const jobs = yield* Jobs
      const random = yield* SecureRandom.SecureRandom
      const mac = yield* Mac.Mac
      const sign = (secret: string, body: string) => signBody(secret, body).pipe(Effect.provideService(Mac.Mac, mac), Effect.orDie)

      const list = (userId: string) =>
        sql`SELECT id, url, created_at, last_at, last_status, last_error FROM webhooks WHERE user_id = ${userId} ORDER BY created_at`.pipe(
          Effect.flatMap(decodeWebhookRows),
          Effect.map((rows) => rows.map(toWebhook)),
          Effect.orDie
        )

      const one = (userId: string, id: string) =>
        sql`SELECT id, url, created_at, last_at, last_status, last_error FROM webhooks WHERE id = ${id} AND user_id = ${userId}`.pipe(
          Effect.flatMap(decodeWebhookRows),
          Effect.orDie,
          Effect.flatMap(([row]) => row === undefined ? Effect.fail(new NotFound({ message: "That webhook doesn't exist." })) : Effect.succeed(toWebhook(row)))
        )

      const create = Effect.fn("Webhooks.create")(function*(userId: string, input: string) {
        const url = checkUrl(input)
        if (url === undefined) return yield* new BadRequest({ message: "Use a web address that starts with https://." })
        const [count] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM webhooks WHERE user_id = ${userId}`.pipe(Effect.orDie)
        if ((count?.n ?? 0) >= MAX_WEBHOOKS) return yield* new BadRequest({ message: `You can have up to ${MAX_WEBHOOKS} webhooks.` })
        const secret = `whsec_${Base64Url.encode(yield* random.randomBytes(24))}`
        const now = yield* Clock.currentTimeMillis
        const id = newId()
        yield* sql`INSERT INTO webhooks ${sql.insert({ id, user_id: userId, url, secret, created_at: now })}`.pipe(Effect.orDie)
        return { webhook: { id, url, createdAt: now, lastAt: null, lastStatus: null, lastError: null }, secret }
      })

      const remove = Effect.fn("Webhooks.remove")(function*(userId: string, id: string) {
        const deleted = yield* sql<{ id: string }>`DELETE FROM webhooks WHERE id = ${id} AND user_id = ${userId} RETURNING id`.pipe(Effect.orDie)
        if (deleted.length === 0) return yield* new NotFound({ message: "That webhook doesn't exist." })
      })

      /** Posts a delivery and records how it went. Answers whether it's worth trying again. */
      const send = Effect.fnUntraced(function*(userId: string, webhookId: string, delivery: WebhookDelivery) {
        const [hook] = yield* sql`SELECT url, secret FROM webhooks WHERE id = ${webhookId} AND user_id = ${userId}`.pipe(
          Effect.flatMap(decodeSecrets),
          Effect.orDie
        )
        if (hook === undefined) return { retry: false }
        const body = JSON.stringify(delivery)
        const outcome = yield* fetcher.postJson(hook.url, body, {
          "user-agent": "Aruvi-Webhook/1",
          "x-aruvi-event": delivery.event,
          "x-aruvi-delivery": `${delivery.id}:${delivery.event}`,
          "x-aruvi-signature": yield* sign(hook.secret, body)
        }).pipe(Effect.result)
        const now = yield* Clock.currentTimeMillis
        const status = outcome._tag === "Success" ? outcome.success : null
        const ok = status !== null && status >= 200 && status < 300
        const error = outcome._tag === "Failure"
          ? outcome.failure.message
          : ok
          ? null
          : `The address answered with ${status}.`
        yield* sql`
          UPDATE webhooks SET last_at = ${now}, last_status = ${status}, last_error = ${error} WHERE id = ${webhookId}
        `.pipe(Effect.orDie)
        const retry = outcome._tag === "Failure"
          ? outcome.failure.retryable
          : !ok && (status === 408 || status === 429 || status! >= 500)
        return { retry }
      })

      const delivery = Effect.fnUntraced(function*(userId: string, activityId: string, event: WebhookDelivery["event"]) {
        const [row] = yield* sql`
          SELECT id, actor_kind, client_name, action, summary, reason, item_ids, created_at
          FROM activity WHERE id = ${activityId} AND user_id = ${userId}
        `.pipe(Effect.flatMap(decodeActivityRows))
        if (row === undefined) return undefined
        const ids = row.item_ids.slice(0, MAX_ITEMS)
        const items = ids.length === 0 ? [] : yield* sql`
          SELECT id, type, title, url, state FROM items WHERE user_id = ${userId} AND ${inList(sql, "id", ids)}
        `.pipe(Effect.flatMap(decodeItemRows))
        return {
          id: row.id,
          event,
          action: row.action,
          summary: row.summary,
          reason: row.reason,
          actor: { kind: row.actor_kind, name: row.actor_kind === "agent" ? row.client_name : null },
          items,
          createdAt: row.created_at
        } satisfies WebhookDelivery
      }, Effect.orDie)

      const test = Effect.fn("Webhooks.test")(function*(userId: string, id: string) {
        yield* one(userId, id)
        const now = yield* Clock.currentTimeMillis
        yield* send(userId, id, {
          id: `test-${newId()}`,
          event: "test",
          action: "test",
          summary: "A test from Aruvi",
          reason: null,
          actor: { kind: "person", name: null },
          items: [],
          createdAt: now
        })
        return yield* one(userId, id)
      })

      const queue = queueWebhooks(sql, jobs)

      const deliver = Effect.fn("Webhooks.deliver")(function*(job: WebhookJob, lastAttempt: boolean) {
        const body = yield* delivery(job.userId, job.activityId, job.event)
        if (body === undefined) return
        const { retry } = yield* send(job.userId, job.webhookId, body)
        if (retry && !lastAttempt) return yield* new DeliveryFailed({ webhookId: job.webhookId })
      })

      return Webhooks.of({ list, create, remove, test, queue, deliver })
    })
  )
}

export class DeliveryFailed extends Schema.TaggedError<DeliveryFailed>()("DeliveryFailed", { webhookId: Schema.String }) {}
