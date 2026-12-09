import { expect, layer } from "@effect/vitest"
import { Clock, Effect, Layer } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { TestClock } from "effect/testing"
import { AiSettings } from "../src/ai/AiSettings.ts"
import { Jobs } from "../src/jobs/Jobs.ts"
import { WorkerLive } from "../src/jobs/Worker.ts"
import { Library } from "../src/library/Library.ts"
import { UserSettings } from "../src/UserSettings.ts"
import { fakeServer } from "./FakeServer.ts"
import { person, TestLibraryOnTestClock } from "./layers.ts"

/**
 * An OpenAI-compatible server that is rate limited for its first chat request.
 * It notes the test clock's time as each request arrives.
 */
const rateLimitedProvider = Clock.clockWith((clock) =>
  Effect.gen(function*() {
    const arrivals: Array<number> = []
    const url = yield* fakeServer(Effect.sync(() => {
      arrivals.push(clock.currentTimeMillisUnsafe())
      if (arrivals.length === 1) return HttpServerResponse.jsonUnsafe({ error: { message: "Rate limit reached" } }, { status: 429 })
      return HttpServerResponse.jsonUnsafe({
        id: "chatcmpl-1",
        object: "chat.completion",
        created: 0,
        model: "fake-chat",
        choices: [{
          index: 0,
          message: { role: "assistant", content: JSON.stringify({ summary: "How to water tomatoes.", tags: ["garden"] }) },
          finish_reason: "stop"
        }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
      })
    }))
    return { url: `${url}/v1`, arrivals }
  })
)

/** Moves the test clock a second at a time until `done` holds. The live pause lets real HTTP requests finish between steps. */
const advanceUntil = <E>(what: string, done: Effect.Effect<boolean, E>) =>
  Effect.gen(function*() {
    for (let step = 0; step < 120; step++) {
      if (yield* done) return
      yield* TestClock.adjust("1 second")
      yield* TestClock.withLive(Effect.sleep("20 millis"))
    }
    return yield* Effect.die(`Waited 120 test seconds for ${what}`)
  })

const alice = person("alice")

layer(WorkerLive.pipe(Layer.provideMerge(TestLibraryOnTestClock)), { buildPerTest: true })("AI work", (it) => {
  it.effect("retries after a rate limit with a delay, then a backfill costs nothing", () =>
    Effect.gen(function*() {
      const provider = yield* rateLimitedProvider
      const library = yield* Library
      yield* (yield* AiSettings).save(
        { provider: "openai-compatible", baseUrl: provider.url, chatModel: "fake-chat", apiKey: "key", embedding: null },
        null
      )
      const { item } = yield* library.saveNote(alice, { note: "Water the tomatoes in the morning, before the sun is high." })

      yield* advanceUntil("the retry", Effect.sync(() => provider.arrivals.length === 2))
      // The queue waits at least 15 seconds before the first retry.
      const [limited, retried] = provider.arrivals as [number, number]
      expect(retried - limited).toBeGreaterThanOrEqual(15_000)
      expect(retried - limited).toBeLessThan(20_000)
      yield* advanceUntil("the summary", library.getItem("alice", item.id).pipe(Effect.map((detail) => detail.summary !== null)))
      expect((yield* library.getItem("alice", item.id)).summary).toBe("How to water tomatoes.")

      // Running the same work again finds matching content hashes and asks nothing.
      yield* (yield* Jobs).backfill("alice")
      for (let step = 0; step < 30; step++) {
        yield* TestClock.adjust("1 second")
        yield* TestClock.withLive(Effect.sleep("10 millis"))
      }
      expect(provider.arrivals).toHaveLength(2)
    }))

  it.effect("follows the person's instructions and keeps to their tags when asked", () =>
    Effect.gen(function*() {
      const bodies: Array<string> = []
      const url = yield* fakeServer(Effect.gen(function*() {
        const request = yield* HttpServerRequest.HttpServerRequest
        bodies.push(yield* request.text)
        return HttpServerResponse.jsonUnsafe({
          id: "chatcmpl-1",
          object: "chat.completion",
          created: 0,
          model: "fake-chat",
          choices: [{
            index: 0,
            message: { role: "assistant", content: JSON.stringify({ summary: "Riego de tomates.", tags: ["tomatoes", "brand-new"] }) },
            finish_reason: "stop"
          }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
        })
      }).pipe(Effect.orDie))
      const library = yield* Library
      yield* (yield* UserSettings).update("alice", { aiInstructions: "Write summaries in Spanish.", aiExistingTagsOnly: true })
      yield* library.saveNote(alice, { note: "An older note", tags: ["Tomatoes"] })
      yield* (yield* AiSettings).save({ provider: "openai-compatible", baseUrl: `${url}/v1`, chatModel: "fake-chat", apiKey: "key", embedding: null }, null)
      const { item } = yield* library.saveNote(alice, { note: "Water the tomatoes in the morning, before the sun is high." })
      yield* advanceUntil("the summary", library.getItem("alice", item.id).pipe(Effect.map((detail) => detail.summary !== null)))
      const detail = yield* library.getItem("alice", item.id)
      expect(detail.summary).toBe("Riego de tomates.")
      expect(detail.tags.map((tag) => tag.name)).toEqual(["tomatoes"])
      expect(bodies.some((body) => body.includes("Write summaries in Spanish.") && body.includes("Never make up a new tag"))).toBe(true)
    }))
})
