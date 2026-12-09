import { expect, layer } from "@effect/vitest"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { Library } from "../src/library/Library.ts"
import { person, TestLibraryOnTestClock } from "./layers.ts"

const alice = person("alice")
const day = 24 * 60 * 60 * 1000

layer(TestLibraryOnTestClock, { buildPerTest: true })("Resurfacing", (it) => {
  it.effect("a reminder brings an item back to the top of Read later when it's due, as a change that can be undone", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const { item } = yield* library.saveNote(alice, { note: "Renew passport" })
      yield* library.updateItems(alice, [item.id], { archived: true })
      const { item: reminded, change } = yield* library.updateItem(alice, item.id, { remindAt: 3 * day })
      expect(reminded.remindAt).toBe(3 * day)
      expect(change.summary).toBe("Set a reminder for “Renew passport”")
      expect((yield* library.search("alice", { query: "is:reminder", state: "archived" })).total).toBe(1)
      expect((yield* Effect.flip(library.updateItem(alice, item.id, { remindAt: -1 })))._tag).toBe("BadRequest")

      expect(yield* library.resurfaceDue).toBe(0)
      yield* TestClock.adjust(3 * day)
      expect(yield* library.resurfaceDue).toBe(1)
      const back = yield* library.getItem("alice", item.id)
      expect(back).toMatchObject({ state: "active", remindAt: null, readLaterAt: 3 * day })
      const [entry] = (yield* library.listActivity("alice", {})).entries
      expect(entry).toMatchObject({ actorKind: "system", clientName: "Reminder", summary: "Brought “Renew passport” back to Read later" })
      expect(yield* library.resurfaceDue).toBe(0)

      yield* library.undo(alice, entry!.id)
      expect(yield* library.getItem("alice", item.id)).toMatchObject({ state: "archived", remindAt: 3 * day, readLaterAt: null })
    }))

  it.effect("shuffle picks old items, skips ones kept lately, and counts what's left", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const { item: old } = yield* library.saveNote(alice, { note: "Old idea" })
      const { item: pinned } = yield* library.saveNote(alice, { note: "Pinned idea" })
      yield* library.updateItems(alice, [pinned.id], { pinned: true })
      yield* TestClock.adjust(20 * day)
      yield* library.saveNote(alice, { note: "New idea" })

      const first = yield* library.shuffle("alice", 5)
      expect(first.items.map((item) => item.id)).toEqual([old.id])
      expect(first.left).toBe(1)
      yield* library.keepItems("alice", [old.id])
      expect(yield* library.shuffle("alice")).toEqual({ items: [], left: 0 })
      yield* TestClock.adjust(91 * day)
      expect((yield* library.shuffle("alice")).left).toBe(2)
      expect((yield* library.shuffle("bob")).left).toBe(0)
      expect((yield* Effect.flip(library.keepItems("bob", [old.id])))._tag).toBe("NotFound")
    }))

  it.effect("highlights can come back in a random order", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const { item } = yield* library.saveNote(alice, { note: "One two three four" })
      yield* library.addHighlight(alice, item.id, { quote: "two" })
      yield* library.addHighlight(alice, item.id, { quote: "four" })
      const page = yield* library.listHighlights("alice", { random: true, limit: 1 })
      expect(page.highlights).toHaveLength(1)
      expect(page.nextOffset).toBeNull()
    }))
})
