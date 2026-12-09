import { expect, layer } from "@effect/vitest"
import { Effect } from "effect"
import { buildContextPack } from "../src/agents/ContextPack.ts"
import { Library } from "../src/library/Library.ts"
import { agent, person, TestLibrary } from "./layers.ts"

const alice = person("alice")

layer(TestLibrary, { buildPerTest: true })("Highlights", (it) => {
  it.effect("a highlight and its note are undoable, searchable, and reach agents", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const { item } = yield* library.saveNote(alice, { title: "Rivers", note: "Rivers carve canyons slowly over time." })
      const { highlight, change } = yield* library.addHighlight(alice, item.id, { quote: "  carve canyons ", prefix: "Rivers " })
      expect(highlight).toMatchObject({ itemId: item.id, quote: "carve canyons", prefix: "Rivers ", note: "" })
      expect(change.summary).toBe("Highlighted “carve canyons” in “Rivers”")

      const noted = yield* library.updateHighlight(agent("alice", "Adding context"), highlight.id, { note: "Erosion example" })
      expect(noted.highlight.note).toBe("Erosion example")
      expect((yield* library.getItem("alice", item.id)).highlights).toEqual([expect.objectContaining({ id: highlight.id, note: "Erosion example" })])
      expect((yield* library.search("alice", { query: "erosion" })).total).toBe(1)
      expect((yield* library.search("alice", { query: "is:highlighted" })).total).toBe(1)

      const pack = yield* buildContextPack(library, "alice", { query: "rivers", folderId: null, maxTokens: 2000 })
      expect(pack.markdown).toContain("### Highlights")
      expect(pack.markdown).toContain("> carve canyons\n</saved-content>\nNote: Erosion example")

      // Undoing the note brings back the empty one; undoing the highlight removes it; redo brings it back.
      yield* library.undo(alice, noted.change.activityId!)
      expect((yield* library.getItem("alice", item.id)).highlights[0]?.note).toBe("")
      yield* library.undo(alice, change.activityId!)
      expect((yield* library.getItem("alice", item.id)).highlights).toEqual([])
      expect((yield* library.search("alice", { query: "is:highlighted" })).total).toBe(0)
      yield* library.redo(alice, change.activityId!)
      expect((yield* library.getItem("alice", item.id)).highlights).toHaveLength(1)

      const removed = yield* library.deleteHighlight(alice, highlight.id)
      expect((yield* library.listHighlights("alice", {})).highlights).toEqual([])
      yield* library.undo(alice, removed.activityId!)
      const page = yield* library.listHighlights("alice", {})
      expect(page.highlights).toEqual([expect.objectContaining({ id: highlight.id, item: { title: "Rivers", url: null, type: "note" } })])
      expect((yield* library.listHighlights("bob", {})).highlights).toEqual([])
      expect((yield* Effect.flip(library.deleteHighlight(person("bob"), highlight.id)))._tag).toBe("NotFound")
      expect((yield* Effect.flip(library.addHighlight(alice, item.id, { quote: "   " }))).message).toContain("Choose some text")
    }))

  it.effect("deleting an item for good takes its highlights, and undo doesn't bring them back without it", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const { item } = yield* library.saveNote(alice, { note: "A short note to mark" })
      const { change } = yield* library.addHighlight(alice, item.id, { quote: "short note" })
      yield* library.trashItems(alice, [item.id])
      yield* library.deleteForever(alice, [item.id])
      yield* library.redo(alice, change.activityId!).pipe(Effect.ignore)
      yield* library.undo(alice, change.activityId!).pipe(Effect.ignore)
      expect((yield* library.listHighlights("alice", {})).highlights).toEqual([])
    }))
})
