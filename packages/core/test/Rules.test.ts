import { expect, layer } from "@effect/vitest"
import { Effect } from "effect"
import { JobQueues, type RulesJob } from "../src/jobs/Jobs.ts"
import { Library } from "../src/library/Library.ts"
import { Rules } from "../src/rules/Rules.ts"
import { UserSettings } from "../src/UserSettings.ts"
import { person, TestLibrary } from "./layers.ts"

const alice = person("alice")

layer(TestLibrary, { buildPerTest: true })("Rules", (it) => {
  it.effect("a rule acts on a new item it matches, once, as itself, and its change can be undone", () =>
    Effect.gen(function*() {
      const rules = yield* Rules
      const library = yield* Library
      yield* library.createFolder(alice, { name: "dev/tools" })
      expect((yield* Effect.flip(rules.create("alice", { name: "x", query: "x", actions: { folder: "nope" } })))._tag).toBe("NotFound")
      const rule = yield* rules.create("alice", {
        name: "GitHub",
        query: "site:github.com",
        actions: { addTags: ["code"], folder: "dev/tools", pin: true }
      })
      expect(rule).toMatchObject({ name: "GitHub", query: "site:github.com", enabled: true, runs: 0 })
      expect(rule.actions.folder).toMatch(/^[0-9a-f-]{36}$/)

      const { item: repo } = yield* library.saveLink(alice, { url: "https://github.com/Effect-TS/effect" })
      const { item: other } = yield* library.saveLink(alice, { url: "https://example.com/post" })
      // Saving queues a check of the new items; the job runs it.
      const queues = yield* JobQueues
      const job = yield* queues.rules.take((job: RulesJob) => Effect.succeed(job)).pipe(Effect.timeout("2 seconds"))
      expect(job.itemIds).toEqual([repo.id])
      yield* rules.apply("alice", [repo.id, other.id])

      const after = yield* library.getItem("alice", repo.id)
      expect(after.tags.map((tag) => tag.name)).toEqual(["code"])
      expect(after.pinnedAt).not.toBeNull()
      expect(after.folderId).toBe(rule.actions.folder)
      expect((yield* library.getItem("alice", other.id)).tags).toEqual([])

      const { entries } = yield* library.listActivity("alice", {})
      expect(entries[0]).toMatchObject({ actorKind: "system", clientName: "Rule “GitHub”" })

      // Undone, it stays undone: the rule doesn't act on the same item again.
      yield* library.undo(alice, entries[0]!.id)
      yield* rules.apply("alice", [repo.id])
      expect((yield* library.getItem("alice", repo.id)).tags).toEqual([])
      expect((yield* rules.list("alice"))[0]?.runs).toBe(1)
      expect(yield* rules.list("bob")).toEqual([])
    }))

  it.effect("running a rule acts on saved items; a rule that's off does nothing", () =>
    Effect.gen(function*() {
      const rules = yield* Rules
      const library = yield* Library
      yield* library.saveNote(alice, { title: "Invoice March", note: "Paid in full" })
      yield* library.saveNote(alice, { title: "Groceries", note: "Milk" })
      const rule = yield* rules.create("alice", { name: "Invoices", query: "invoice", actions: { archive: true }, enabled: false })
      const [invoice] = (yield* library.search("alice", { query: "invoice" })).items
      yield* rules.apply("alice", [invoice!.id])
      expect((yield* library.getItem("alice", invoice!.id)).state).toBe("active")

      expect(yield* rules.run("alice", rule.id)).toEqual({ items: 1 })
      expect((yield* library.getItem("alice", invoice!.id)).state).toBe("archived")
      expect(yield* rules.run("alice", rule.id)).toEqual({ items: 0 })

      const updated = yield* rules.update("alice", rule.id, { enabled: true, query: "groceries" })
      expect(updated).toMatchObject({ enabled: true, query: "groceries", name: "Invoices" })
      expect((yield* Effect.flip(rules.update("alice", rule.id, { actions: {} }))).message).toContain("at least one")
      expect((yield* Effect.flip(rules.run("bob", rule.id)))._tag).toBe("NotFound")
      yield* rules.remove("alice", rule.id)
      expect(yield* rules.list("alice")).toEqual([])
    }))

  it.effect("AI instructions and the tag limit are kept per person", () =>
    Effect.gen(function*() {
      const settings = yield* UserSettings
      yield* settings.update("alice", { aiInstructions: "  Summaries in Spanish. ", aiExistingTagsOnly: true })
      expect(yield* settings.get("alice")).toMatchObject({ aiInstructions: "Summaries in Spanish.", aiExistingTagsOnly: true, theme: "system" })
      expect(yield* settings.get("bob")).toMatchObject({ aiInstructions: "", aiExistingTagsOnly: false })
    }))
})
