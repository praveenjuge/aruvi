import { expect, layer } from "@effect/vitest"
import { Effect } from "effect"
import { cleanTag } from "../src/library/Tags.ts"
import { linksIn } from "../src/library/Links.ts"
import { Library } from "../src/library/Library.ts"
import { person, TestLibrary } from "./layers.ts"

const alice = person("alice")

layer(TestLibrary, { buildPerTest: true })("Links and nested tags", (it) => {
  it.effect("notes link to items with [[Title]] or a link to their page, and items show what links to them", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const { item: kaveri } = yield* library.saveNote(alice, { title: "Kaveri", note: "A river in the south." })
      const { item: delta } = yield* library.saveNote(alice, { title: "Delta", note: "Where it meets the sea." })
      const { item: trip } = yield* library.saveNote(alice, {
        title: "Trip plan",
        note: `Start at [[kaveri|the river]], end at the [link](https://aruvi.example.com/items/${delta.id}). Maybe [[Hogenakkal]].`
      })
      yield* library.saveNote(person("bob"), { title: "Bob's", note: "[[Kaveri]]" })

      const detail = yield* library.getItem("alice", trip.id)
      expect(detail.links).toEqual([
        { label: "kaveri", item: { id: kaveri.id, title: "Kaveri", type: "note", url: null } },
        { label: "Hogenakkal", item: null },
        { label: delta.id, item: { id: delta.id, title: "Delta", type: "note", url: null } }
      ])
      expect((yield* library.getItem("alice", kaveri.id)).backlinks.map((item) => item.id)).toEqual([trip.id])
      expect((yield* library.getItem("alice", delta.id)).backlinks.map((item) => item.id)).toEqual([trip.id])
      // A trashed note stops linking.
      yield* library.trashItems(alice, [trip.id])
      expect((yield* library.getItem("alice", kaveri.id)).backlinks).toEqual([])
      // The search index doesn't hold every title, and these link all the same.
      const { item: wave } = yield* library.saveNote(alice, { title: "🌊", note: "" })
      const { item: c } = yield* library.saveNote(alice, { title: "C++ (\"notes\")", note: "" })
      const { item: tamil } = yield* library.saveNote(alice, { title: "காவிரி ஆறு", note: "" })
      const { item: list } = yield* library.saveNote(alice, { title: "List", note: "[[🌊]] [[c++ (\"notes\")]] [[காவிரி ஆறு|ஆறு]]" })
      expect((yield* library.getItem("alice", list.id)).links!.map(({ item }) => item?.id)).toEqual([wave.id, c.id, tamil.id])
      for (const { id } of [wave, c, tamil]) expect((yield* library.getItem("alice", id)).backlinks.map((item) => item.id)).toEqual([list.id])
      expect(linksIn("[[a]] [[a]] [[ ]] [[b|c]]").titles).toEqual(["a", "b"])
    }))

  it.effect("a / nests tags; a tag finds its nested ones, and renaming takes them along", () =>
    Effect.gen(function*() {
      expect(cleanTag(" Dev /  Rust/ ")).toBe("dev/rust")
      expect(cleanTag("//dev")).toBe("dev")
      const library = yield* Library
      yield* library.saveNote(alice, { note: "Borrowing", tags: ["dev/rust"] })
      yield* library.saveNote(alice, { note: "Effects", tags: ["dev/ts", "dev"] })
      yield* library.saveNote(alice, { note: "Devices", tags: ["devices"] })
      expect((yield* library.search("alice", { query: "tag:dev" })).total).toBe(2)
      expect((yield* library.search("alice", { query: "tag:dev/rust" })).total).toBe(1)
      expect((yield* library.search("alice", { query: "-tag:dev" })).total).toBe(1)

      const change = yield* library.mergeTags(alice, ["dev"], "code")
      expect(change.summary).toBe("Renamed the tag “dev” to “code”")
      expect((yield* library.listTags("alice")).map((tag) => tag.name)).toEqual(["code", "code/rust", "code/ts", "devices"])
      yield* library.undo(alice, change.activityId!)
      expect((yield* library.listTags("alice")).map((tag) => tag.name)).toEqual(["dev", "dev/rust", "dev/ts", "devices"])
    }))
})
