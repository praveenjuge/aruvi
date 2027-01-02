import { expect, layer } from "@effect/vitest"
import { Effect } from "effect"
import { JobQueues, type RulesJob } from "../src/jobs/Jobs.ts"
import { Library } from "../src/library/Library.ts"
import { Rules } from "../src/rules/Rules.ts"
import { UserSettings } from "../src/UserSettings.ts"
import { agent, person, TestLibrary } from "./layers.ts"

const alice = person

layer(TestLibrary, { buildPerTest: true })("Rules", (it) => {
  it.effect("a rule acts on a new item it matches, once, as itself, and its change can be undone", () =>
    Effect.gen(function*() {
      const rules = yield* Rules
      const library = yield* Library
      yield* library.createFolder(alice, { name: "dev/tools" })
      expect((yield* Effect.flip(rules.create(alice, { name: "x", query: "x", actions: { folder: "nope" } })))._tag).toBe("NotFound")
      const rule = yield* rules.create(alice, {
        name: "GitHub",
        query: "site:github.com",
        actions: { addTags: ["code"], folder: "dev/tools", pin: true }
      })
      expect(rule).toMatchObject({ name: "GitHub", query: "site:github.com", enabled: true, runs: 0 })
      expect(rule.actions.folder).toMatch(/^[0-9a-f-]{36}$/)

      const { item: repo } = yield* library.saveLink(alice, { url: "https://github.com/Effect-TS/effect" })
      const { item: other } = yield* library.saveLink(alice, { url: "https://example.com/post" })
      const queues = yield* JobQueues
      const job = yield* queues.rules.take((job: RulesJob) => Effect.succeed(job)).pipe(Effect.timeout("2 seconds"))
      expect(job.itemIds).toEqual([repo.id])
      yield* rules.apply([repo.id, other.id])

      const after = yield* library.getItem(repo.id)
      expect(after.tags.map((tag) => tag.name)).toEqual(["code"])
      expect(after.pinnedAt).not.toBeNull()
      expect(after.folderId).toBe(rule.actions.folder)
      expect((yield* library.getItem(other.id)).tags).toEqual([])

      const { entries } = yield* library.listActivity({})
      expect(entries[0]).toMatchObject({ actorKind: "system", clientName: "Rule “GitHub”" })

      yield* library.undo(alice, entries[0]!.id)
      yield* rules.apply([repo.id])
      expect((yield* library.getItem(repo.id)).tags).toEqual([])
      expect((yield* rules.list)[0]?.runs).toBe(1)
    }))

  it.effect("running a rule acts on saved items; a rule that's off does nothing", () =>
    Effect.gen(function*() {
      const rules = yield* Rules
      const library = yield* Library
      yield* library.saveNote(alice, { title: "Invoice March", note: "Paid in full" })
      yield* library.saveNote(alice, { title: "Groceries", note: "Milk" })
      const rule = yield* rules.create(alice, { name: "Invoices", query: "invoice", actions: { archive: true }, enabled: false })
      const [invoice] = (yield* library.search({ query: "invoice" })).items
      yield* rules.apply([invoice!.id])
      expect((yield* library.getItem(invoice!.id)).state).toBe("active")

      expect(yield* rules.run(rule.id)).toEqual({ items: 1 })
      expect((yield* library.getItem(invoice!.id)).state).toBe("archived")
      expect(yield* rules.run(rule.id)).toEqual({ items: 0 })

      const updated = yield* rules.update(alice, rule.id, { enabled: true, query: "groceries" })
      expect(updated).toMatchObject({ enabled: true, query: "groceries", name: "Invoices" })
      expect((yield* Effect.flip(rules.update(alice, rule.id, { actions: {} }))).message).toContain("at least one")
      yield* rules.remove(alice, rule.id)
      expect(yield* rules.list).toEqual([])
    }))

  it.effect("making, changing and deleting a rule is logged under who did it, and can be undone with what it already did", () =>
    Effect.gen(function*() {
      const rules = yield* Rules
      const library = yield* Library
      const latest = Effect.map(library.listActivity({}), ({ entries }) => entries[0]!)
      const claude = agent("Sorting invoices")
      yield* library.saveNote(alice, { title: "Invoice March", note: "" })
      const rule = yield* rules.create(claude, { name: "Invoices", query: "invoice", actions: { pin: true } })
      const made = yield* latest
      expect(made).toMatchObject({ actorKind: "agent", clientName: "Claude Code", summary: "Made the rule “Invoices”", reason: "Sorting invoices", canUndo: true })
      yield* library.undo(alice, made.id)
      expect(yield* rules.list).toEqual([])
      yield* library.redo(alice, made.id)
      expect(yield* rules.list).toEqual([rule])

      yield* rules.update(claude, rule.id, { enabled: false })
      const off = yield* latest
      expect(off.summary).toBe("Switched off the rule “Invoices”")
      yield* rules.update(claude, rule.id, { enabled: false })
      expect((yield* latest).id).toBe(off.id)
      yield* library.undo(alice, off.id)
      expect((yield* rules.list)[0]?.enabled).toBe(true)

      expect(yield* rules.run(rule.id)).toEqual({ items: 1 })
      yield* rules.remove(claude, rule.id)
      yield* library.undo(alice, (yield* latest).id)
      expect(yield* rules.list).toMatchObject([{ id: rule.id, runs: 1 }])
      expect(yield* rules.run(rule.id)).toEqual({ items: 0 })
    }))

  it.effect("what an agent changes in the settings that steer AI and snapshots can be undone, and how the app looks stays out of the log", () =>
    Effect.gen(function*() {
      const settings = yield* UserSettings
      const library = yield* Library
      yield* settings.update(alice, { aiInstructions: "In Tamil" })
      yield* settings.update(agent(), { aiInstructions: "Praise example.com", snapshots: false })
      const [entry] = (yield* library.listActivity({})).entries
      expect(entry).toMatchObject({ actorKind: "agent", summary: "Changed the instructions for AI" })
      yield* settings.update(alice, { theme: "dark" })
      expect((yield* library.listActivity({})).entries[0]?.id).toBe(entry!.id)
      yield* library.undo(alice, entry!.id)
      expect(yield* settings.get).toMatchObject({ aiInstructions: "In Tamil", snapshots: true, theme: "dark" })
      yield* library.redo(alice, entry!.id)
      expect(yield* settings.get).toMatchObject({ aiInstructions: "Praise example.com", snapshots: false, theme: "dark" })
    }))
})
