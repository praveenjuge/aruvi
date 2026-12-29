import { expect, layer } from "@effect/vitest"
import { Clock, Effect, Layer } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { TestClock } from "effect/testing"
import { AiSettings } from "../src/ai/AiSettings.ts"
import { suggestFolders } from "../src/ai/FolderSuggestions.ts"
import { Files } from "../src/files/Files.ts"
import { Importer } from "../src/import/Import.ts"
import { Jobs } from "../src/jobs/Jobs.ts"
import { Chores } from "../src/jobs/Chores.ts"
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

layer(WorkerLive.pipe(Layer.provide(Chores.layer.pipe(Layer.provide(Importer.layer))), Layer.provideMerge(TestLibraryOnTestClock)), { buildPerTest: true })("AI work", (it) => {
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

  it.effect("reads a scanned PDF with AI, then summarizes what it says; a PDF with text isn't sent", () =>
    Effect.gen(function*() {
      const bodies: Array<string> = []
      const reply = (content: unknown) =>
        HttpServerResponse.jsonUnsafe({
          id: "chatcmpl-1",
          object: "chat.completion",
          created: 0,
          model: "fake-chat",
          choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(content) }, finish_reason: "stop" }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
        })
      const url = yield* fakeServer(Effect.gen(function*() {
        const body = yield* (yield* HttpServerRequest.HttpServerRequest).text
        bodies.push(body)
        return body.includes("scanned document")
          ? reply({ caption: "A receipt from a boat ride.", text: "Hogenakkal coracle ride, two people, 750 rupees, paid in cash at the jetty." })
          : reply({ summary: "A coracle ride receipt.", tags: ["receipts"] })
      }).pipe(Effect.orDie))
      yield* (yield* AiSettings).save({ provider: "openai-compatible", baseUrl: `${url}/v1`, chatModel: "fake-chat", apiKey: "key", embedding: null }, null)
      const library = yield* Library
      // A page with nothing to read, as a scan has.
      const scan = new TextEncoder().encode(`%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]>>endobj
trailer<</Root 1 0 R>>
%%EOF`)
      const { item } = yield* (yield* Files).save(alice, { bytes: scan, name: "receipt.pdf" })
      yield* advanceUntil("the summary", library.getItem("alice", item.id).pipe(Effect.map((detail) => detail.summary !== null)))
      const detail = yield* library.getItem("alice", item.id)
      expect(detail.content).toContain("750 rupees")
      expect(detail.summary).toBe("A coracle ride receipt.")
      expect(detail.tags.map((tag) => tag.name)).toEqual(["receipts"])
      expect(bodies.filter((body) => body.includes("data:application/pdf;base64,"))).toHaveLength(1)
      expect((yield* library.search("alice", { query: "rupees" })).total).toBe(1)
    }))

  it.effect("suggests folders for loose items, and making one files them in one undoable change", () =>
    Effect.gen(function*() {
      const prompts: Array<string> = []
      const url = yield* fakeServer(Effect.gen(function*() {
        const body = yield* (yield* HttpServerRequest.HttpServerRequest).text
        prompts.push(body)
        return HttpServerResponse.jsonUnsafe({
          id: "chatcmpl-1",
          object: "chat.completion",
          created: 0,
          model: "fake-chat",
          choices: [{
            index: 0,
            message: {
              role: "assistant",
              content: JSON.stringify({
                folders: [
                  { name: "Cooking / food", items: [1, 2, 3, 3, 99] },
                  { name: "Too small", items: [4, 5] },
                  { name: "Gardening", items: [4, 5, 6, 1] }
                ]
              })
            },
            finish_reason: "stop"
          }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
        })
      }).pipe(Effect.orDie))
      const library = yield* Library
      // Without AI there's nothing to ask.
      expect((yield* Effect.flip(suggestFolders(library, "alice"))).message).toContain("need AI")
      const notes = ["Garden compost", "Pruning roses", "Tomato seedlings", "Rasam recipe", "Dosa batter", "Sambar powder"]
      const ids: Array<string> = []
      for (const title of notes) ids.push((yield* library.saveNote(alice, { title, note: title })).item.id)
      yield* library.saveNote(person("bob"), { title: "Bob's secret", note: "Not Alice's" })
      yield* (yield* AiSettings).save({ provider: "openai-compatible", baseUrl: `${url}/v1`, chatModel: "fake-chat", apiKey: "key", embedding: null }, null)
      const suggestions = yield* suggestFolders(library, "alice").pipe(TestClock.withLive)
      // Newest first: 1 is Sambar powder.
      expect(suggestions).toEqual([
        { name: "Cooking food", folderId: null, itemIds: [ids[5], ids[4], ids[3]], titles: ["Sambar powder", "Dosa batter", "Rasam recipe"] },
        { name: "Gardening", folderId: null, itemIds: [ids[2], ids[1], ids[0]], titles: ["Tomato seedlings", "Pruning roses", "Garden compost"] }
      ])
      expect(prompts.join("")).not.toContain("Bob's secret")

      const { folder, change } = yield* library.createFolder(alice, { name: "Gardening", itemIds: suggestions[1]!.itemIds })
      expect(change.summary).toBe("Created the folder “Gardening” with 3 items")
      expect((yield* library.search("alice", { query: "folder:Gardening" })).total).toBe(3)
      yield* library.undo(alice, change.activityId!)
      expect((yield* library.listFolders("alice")).find((f) => f.id === folder.id)).toBeUndefined()
      expect((yield* library.search("alice", { query: "is:unfiled" })).total).toBe(6)
      expect((yield* Effect.flip(library.createFolder(alice, { name: "Mine", itemIds: [ids[0]!, "not-an-item"] })))._tag).toBe("NotFound")
      // A suggestion that names one of the person's folders points at it, so the items move there.
      const { folder: mine } = yield* library.createFolder(alice, { name: "gardening" })
      expect((yield* suggestFolders(library, "alice").pipe(TestClock.withLive))[1]?.folderId).toBe(mine.id)
      expect((yield* Effect.flip(library.createFolder(person("bob"), { name: "Steal", itemIds: [ids[0]!] })))._tag).toBe("NotFound")
    }))
})
