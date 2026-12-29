import { expect, layer } from "@effect/vitest"
import { Clock, Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { AiSettings } from "../src/ai/AiSettings.ts"
import { suggestFolders } from "../src/ai/FolderSuggestions.ts"
import { makeWorkersAi, WorkersAi } from "../src/ai/WorkersAi.ts"
import { Importer } from "../src/import/Import.ts"
import { Jobs } from "../src/jobs/Jobs.ts"
import { Chores } from "../src/jobs/Chores.ts"
import { WorkerLive } from "../src/jobs/Worker.ts"
import { Library } from "../src/library/Library.ts"
import { UserSettings } from "../src/UserSettings.ts"
import { person, TestLibraryOnTestClock } from "./layers.ts"

/** Stands in for Cloudflare's AI. Each test says what it answers, given everything it was sent. */
let answer: (body: string) => Response = () => Response.json({}, { status: 500 })
const FakeAi = Layer.succeed(WorkersAi, makeWorkersAi({
  run: async (_model, input) => "messages" in input
    ? answer(JSON.stringify(input))
    // Every text points the same way, since nothing here searches by meaning.
    : Response.json({ object: "list", model: "fake", data: (input.input as Array<string>).map((_, index) => ({ object: "embedding", index, embedding: [1, 0] })), usage: { prompt_tokens: 1, total_tokens: 1 } })
}))

/** A chat answer, in the format Cloudflare gives it. */
const reply = (content: unknown) =>
  Response.json({
    id: "chatcmpl-1",
    object: "chat.completion",
    created: 0,
    model: "fake",
    choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(content) }, finish_reason: "stop" }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
  })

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

layer(WorkerLive.pipe(Layer.provide(Chores.layer.pipe(Layer.provide(Importer.layer))), Layer.provideMerge(TestLibraryOnTestClock), Layer.provide(FakeAi)), { buildPerTest: true })("AI work", (it) => {
  it.effect("retries after a rate limit with a delay, then a backfill costs nothing", () =>
    Effect.gen(function*() {
      const clock = yield* Clock.Clock
      const arrivals: Array<number> = []
      answer = () => {
        arrivals.push(clock.currentTimeMillisUnsafe())
        return arrivals.length === 1
          ? new Response("3040: Capacity temporarily exceeded, please try again.", { status: 429 })
          : reply({ summary: "How to water tomatoes.", tags: ["garden"] })
      }
      const library = yield* Library
      const { item } = yield* library.saveNote(alice, { note: "Water the tomatoes in the morning, before the sun is high." })

      yield* advanceUntil("the retry", Effect.sync(() => arrivals.length === 2))
      // The queue waits at least 15 seconds before the first retry.
      const [limited, retried] = arrivals as [number, number]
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
      expect(arrivals).toHaveLength(2)
    }))

  it.effect("follows the person's instructions and keeps to their tags when asked", () =>
    Effect.gen(function*() {
      const bodies: Array<string> = []
      answer = (body) => {
        bodies.push(body)
        return reply({ summary: "Riego de tomates.", tags: ["tomatoes", "brand-new"] })
      }
      const library = yield* Library
      yield* (yield* UserSettings).update("alice", { aiInstructions: "Write summaries in Spanish.", aiExistingTagsOnly: true })
      yield* library.saveNote(alice, { note: "An older note", tags: ["Tomatoes"] })
      const { item } = yield* library.saveNote(alice, { note: "Water the tomatoes in the morning, before the sun is high." })
      yield* advanceUntil("the summary", library.getItem("alice", item.id).pipe(Effect.map((detail) => detail.summary !== null)))
      const detail = yield* library.getItem("alice", item.id)
      expect(detail.summary).toBe("Riego de tomates.")
      expect(detail.tags.map((tag) => tag.name)).toEqual(["tomatoes"])
      expect(bodies.some((body) => body.includes("Write summaries in Spanish.") && body.includes("Never make up a new tag"))).toBe(true)
    }))

  it.effect("suggests folders for loose items, and making one files them in one undoable change", () =>
    Effect.gen(function*() {
      const prompts: Array<string> = []
      answer = (body) => {
        prompts.push(body)
        return reply({
          folders: [
            { name: "Cooking / food", items: [1, 2, 3, 3, 99] },
            { name: "Too small", items: [4, 5] },
            { name: "Gardening", items: [4, 5, 6, 1] }
          ]
        })
      }
      const library = yield* Library
      // While AI is off there's nothing to ask.
      yield* (yield* AiSettings).setEnabled(false)
      expect((yield* Effect.flip(suggestFolders(library, "alice"))).message).toContain("need AI")
      const notes = ["Garden compost", "Pruning roses", "Tomato seedlings", "Rasam recipe", "Dosa batter", "Sambar powder"]
      const ids: Array<string> = []
      for (const title of notes) ids.push((yield* library.saveNote(alice, { title, note: title })).item.id)
      yield* library.saveNote(person("bob"), { title: "Bob's secret", note: "Not Alice's" })
      yield* (yield* AiSettings).setEnabled(true)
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
