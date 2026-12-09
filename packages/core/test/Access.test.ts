import { expect, layer } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { ApiTokens } from "../src/account/ApiTokens.ts"
import { signBody, Webhooks } from "../src/hooks/Webhooks.ts"
import { InstanceSettings } from "../src/InstanceSettings.ts"
import { JobQueues, type WebhookJob } from "../src/jobs/Jobs.ts"
import { Library } from "../src/library/Library.ts"
import { fakeServer } from "./FakeServer.ts"
import { person, TestLibrary } from "./layers.ts"

const alice = person("alice")

layer(TestLibrary, { buildPerTest: true })("API tokens and webhooks", (it) => {
  it.effect("a token works until it's deleted, only for its owner, and shows once", () =>
    Effect.gen(function*() {
      const tokens = yield* ApiTokens
      const { token, secret } = yield* tokens.create("alice", "  iPhone Shortcut ", "read")
      expect(secret).toMatch(/^aruvi_[A-Za-z0-9_-]{40,}$/)
      expect(token).toMatchObject({ name: "iPhone Shortcut", access: "read", lastUsedAt: null })
      const owner = yield* tokens.verify(secret)
      expect(owner).toMatchObject({ userId: "alice", token: { id: token.id, access: "read" } })
      expect((yield* tokens.list("alice"))[0]?.lastUsedAt).not.toBeNull()
      expect(yield* tokens.list("bob")).toEqual([])
      expect(yield* tokens.verify(`${secret}x`)).toBeUndefined()
      expect(yield* tokens.verify("not-a-token")).toBeUndefined()
      expect((yield* Effect.flip(tokens.remove("bob", token.id)))._tag).toBe("NotFound")
      yield* tokens.remove("alice", token.id)
      expect(yield* tokens.verify(secret)).toBeUndefined()
      expect((yield* Effect.flip(tokens.create("alice", " ", "write"))).message).toContain("name")
    }))

  it.effect("each change queues a delivery per webhook, signed, and a retry is asked for when the receiver is down", () =>
    Effect.gen(function*() {
      const received: Array<{ body: string; signature: string | undefined; delivery: string | undefined }> = []
      let status = 503
      const server = yield* fakeServer(Effect.gen(function*() {
        const request = yield* HttpServerRequest.HttpServerRequest
        const body = yield* request.text
        received.push({ body, signature: request.headers["x-aruvi-signature"], delivery: request.headers["x-aruvi-delivery"] })
        return HttpServerResponse.empty({ status })
      }))
      yield* (yield* InstanceSettings).update({ allowPrivateNetworkFetch: true })
      const webhooks = yield* Webhooks
      const library = yield* Library
      expect((yield* Effect.flip(webhooks.create("alice", "ftp://example.com"))).message).toContain("https://")
      const { webhook, secret } = yield* webhooks.create("alice", `${server}/hook`)
      expect(secret).toMatch(/^whsec_/)

      const { item, change } = yield* library.saveLink(alice, { url: "https://example.com/falls", title: "Falls" })
      const queues = yield* JobQueues
      const job = yield* queues.webhook.take((job: WebhookJob) => Effect.succeed(job)).pipe(Effect.timeout("2 seconds"))
      expect(job).toEqual({ userId: "alice", webhookId: webhook.id, activityId: change.activityId, event: "change" })

      const failed = yield* Effect.flip(webhooks.deliver(job, false))
      expect(failed._tag).toBe("DeliveryFailed")
      expect((yield* webhooks.list("alice"))[0]).toMatchObject({ lastStatus: 503, lastError: "The address answered with 503." })
      status = 204
      yield* webhooks.deliver(job, false)
      expect(received).toHaveLength(2)
      const sent = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Any))(received[1]!.body)
      expect(sent).toMatchObject({
        id: change.activityId,
        event: "change",
        action: "save",
        actor: { kind: "person", name: null },
        items: [{ id: item.id, title: "Falls", url: "https://example.com/falls", type: "link", state: "active" }]
      })
      expect(received[0]!.delivery).toBe(received[1]!.delivery)
      expect(received[1]!.signature).toBe(yield* signBody(secret, received[1]!.body))
      expect((yield* webhooks.list("alice"))[0]).toMatchObject({ lastStatus: 204, lastError: null })

      yield* library.undo(alice, change.activityId!)
      const undo = yield* queues.webhook.take((job: WebhookJob) => Effect.succeed(job)).pipe(Effect.timeout("2 seconds"))
      expect(undo.event).toBe("undo")

      const tested = yield* webhooks.test("alice", webhook.id)
      expect(tested.lastStatus).toBe(204)
      expect((yield* Effect.flip(webhooks.test("bob", webhook.id)))._tag).toBe("NotFound")
      yield* webhooks.remove("alice", webhook.id)
      expect(yield* webhooks.list("alice")).toEqual([])
    }))
})
