import { expect, layer } from "@effect/vitest"
import { Clock, Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { AiSettings } from "../src/ai/AiSettings.ts"
import { Jobs } from "../src/jobs/Jobs.ts"
import { WorkerLive } from "../src/jobs/Worker.ts"
import { Library } from "../src/library/Library.ts"
import { person, TestLibraryOnTestClock } from "./layers.ts"

/**
 * An OpenAI-compatible server that is rate limited for its first chat request.
 * It notes the test clock's time as each request arrives.
 */
const rateLimitedProvider = Effect.acquireRelease(
  Clock.clockWith((clock) =>
    Effect.sync(() => {
      const arrivals: Array<number> = []
      const server = Bun.serve({
        port: 0,
        fetch: () => {
          arrivals.push(clock.currentTimeMillisUnsafe())
          if (arrivals.length === 1) return Response.json({ error: { message: "Rate limit reached" } }, { status: 429 })
          return Response.json({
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
        }
      })
      return { url: `http://127.0.0.1:${server.port}/v1`, arrivals, stop: () => server.stop(true) }
    })
  ),
  (provider) => Effect.promise(provider.stop)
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
        "instance",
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
})
