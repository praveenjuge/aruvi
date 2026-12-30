import { parseSearch, removeFilter } from "@aruvi/api/domain/SearchQuery"
import { normalizeUrl } from "@aruvi/api/urls"
import { describe, expect, it, layer } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"
import { replaceChunks } from "../src/ai/Vectors.ts"
import { EMBEDDING_MODEL } from "../src/ai/WorkersAi.ts"
import { Library } from "../src/library/Library.ts"
import { searchItems } from "../src/library/Search.ts"
import { agent, person, TestLibrary } from "./layers.ts"

const alice = person("alice")
const bob = person("bob")

layer(TestLibrary, { buildPerTest: true })("Library", (it) => {
  it.effect("merges a second save of the same page and moves it to the top", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const first = yield* library.saveLink(alice, { url: "https://www.example.com/post/?utm_source=x#top", note: "first", tags: ["Reading"] })
      expect(first.merged).toBe(false)
      expect(first.item.url).toBe("https://www.example.com/post/")
      yield* library.saveLink(alice, { url: "https://example.com/other" })
      const second = yield* library.saveLink(alice, { url: "example.com/post", note: "second", tags: ["later"] })
      expect(second.merged).toBe(true)
      expect(second.item.id).toBe(first.item.id)
      expect(second.item.note).toBe("first\n\nsecond")
      expect(second.item.tags.map((t) => t.name)).toEqual(["later", "reading"])
      const page = yield* library.search("alice", { query: "" })
      expect(page.items[0]?.id).toBe(first.item.id)
      expect(page.total).toBe(2)
    }))

  it.effect("changes hundreds of items at once, and undoes it", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const ids: Array<string> = []
      for (let n = 0; n < 250; n++) ids.push((yield* library.saveNote(alice, { title: `Note ${n}`, note: "" })).item.id)
      const change = yield* library.updateItems(alice, ids, { addTags: ["many"] })
      expect((yield* library.search("alice", { query: "tag:many", limit: 200 })).total).toBe(250)
      expect(yield* library.matching("alice", "tag:many", ids)).toHaveLength(250)
      yield* library.undo(alice, change.activityId!)
      expect((yield* library.search("alice", { query: "tag:many" })).total).toBe(0)
    }))

  it.effect("rewrites an item's search entry only when its words change", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const sql = yield* SqlClient.SqlClient
      const { item } = yield* library.saveNote(alice, { title: "Kaveri", note: "A river in the south.", tags: ["trips"] })
      const { item: folder } = yield* library.saveNote(alice, { title: "Other", note: "" })
      const indexed = Effect.map(sql`SELECT 1 FROM items_fts f JOIN items i ON i.seq = f.rowid WHERE i.id = ${item.id}`, (rows) => rows.length === 1)
      // Taken out behind the library's back, so it only returns when something writes it.
      yield* sql`DELETE FROM items_fts WHERE rowid = (SELECT seq FROM items WHERE id = ${item.id})`
      const change = yield* library.updateItems(alice, [item.id, folder.id], { archived: true })
      yield* library.undo(alice, change.activityId!)
      yield* library.updateItems(alice, [item.id], { pinned: true, readLater: true })
      expect(yield* indexed).toBe(false)
      yield* library.updateItems(alice, [item.id], { addTags: ["south"] })
      expect(yield* indexed).toBe(true)
      expect((yield* library.search("alice", { query: "south" })).total).toBe(1)
    }))

  it.effect("empties a large trash in steps, and says how many went", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const ids: Array<string> = []
      for (let n = 0; n < 620; n++) ids.push((yield* library.saveNote(alice, { title: `Note ${n}`, note: "" })).item.id)
      yield* library.trashItems(alice, ids.slice(0, 500))
      yield* library.trashItems(alice, ids.slice(500, 610))
      expect((yield* library.emptyTrash(alice)).summary).toBe("Emptied the trash (610 items)")
      expect((yield* library.search("alice", { query: "is:trashed" })).total).toBe(0)
      const { entries } = yield* library.listActivity("alice", { limit: 2 })
      expect(entries.map(({ summary }) => summary)).toEqual(["Emptied the trash (110 items)", "Emptied the trash (500 items)"])
    }))

  it.effect("says how many match on every page, also when the library changes in between", () =>
    Effect.gen(function*() {
      const library = yield* Library
      for (let n = 0; n < 7; n++) yield* library.saveNote(alice, { title: `Boat ${n}`, note: "" })
      const total = (query: string, offset: number) => Effect.map(library.search("alice", { query, limit: 3, offset }), ({ total }) => total)
      for (const query of ["boat", ""]) {
        for (const offset of [0, 3, 6, 9]) expect(yield* total(query, offset)).toBe(7)
      }
      expect(yield* total("boat", 0)).toBe(7)
      yield* library.saveNote(alice, { title: "Boat 8", note: "" })
      expect(yield* total("boat", 3)).toBe(8)
    }))

  it.effect("site: finds a site, the pages under it and its subdomains, however long its name is", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const long = `${"a-very-long-name".repeat(3)}.example-company.com`
      for (const url of [`https://${long}/post`, `https://docs.${long}/`, "https://another-company.com/", "https://notexample.com/", "https://example.com/Docs/One"]) {
        yield* library.saveLink(alice, { url })
      }
      const total = (query: string) => library.search("alice", { query }).pipe(Effect.map((page) => page.total))
      expect(yield* total(`site:${long}`)).toBe(2)
      expect(yield* total(`-site:${long}`)).toBe(3)
      expect(yield* total("site:example.com")).toBe(1)
      expect(yield* total("site:example.com site:another-company.com")).toBe(2)
    }))

  it.effect("finds a saved link from another form of its address, only in the owner's library", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const { item } = yield* library.saveLink(alice, { url: "https://www.youtube.com/watch?v=abc123&t=10" })
      expect((yield* library.findLink("alice", "http://youtu.be/abc123?t=10&si=share"))?.id).toBe(item.id)
      expect((yield* library.findLink("alice", "m.youtube.com/watch?t=10&v=abc123&utm_medium=x"))?.id).toBe(item.id)
      expect((yield* library.findLink("alice", "https://www.youtu.be/abc123?t=10"))?.id).toBe(item.id)
      expect(yield* library.findLink("alice", "https://youtube.com/watch?v=other")).toBeNull()
      expect(yield* library.findLink("bob", "https://youtube.com/watch?v=abc123&t=10")).toBeNull()
      expect((yield* Effect.flip(library.findLink("alice", "not a link")))._tag).toBe("BadRequest")
      // site: filters follow the same rules, so the short and mobile hosts still find it.
      for (const site of ["youtu.be", "m.youtube.com", "www.youtube.com"]) {
        expect((yield* library.search("alice", { query: `site:${site}` })).items.map((i) => i.id)).toEqual([item.id])
      }
      // Removing the chip, which shows youtube.com, takes the typed filter away.
      expect(removeFilter("talks site:youtu.be", "site", "youtube.com")).toBe("talks")
    }))

  it.effect("rejects things that aren't web addresses", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const error = yield* Effect.flip(library.saveLink(alice, { url: "javascript:alert(1)" }))
      expect(error._tag).toBe("BadRequest")
    }))

  it.effect("merges a tag into one an item already has, keeping it the person's own", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const { item: both } = yield* library.saveNote(alice, { note: "Both", tags: ["design"] })
      const { item: aiOnly } = yield* library.saveNote(alice, { note: "AI only" })
      yield* library.addAiTags("alice", both.id, ["ui"])
      yield* library.addAiTags("alice", aiOnly.id, ["ui"])
      const merge = yield* library.mergeTags(alice, ["ui"], "design")
      const tagsOf = (id: string) =>
        library.getItem("alice", id).pipe(Effect.map((item) => item.tags.map((t) => [t.name, t.addedBy])))
      expect(yield* tagsOf(both.id)).toEqual([["design", "person"]])
      expect(yield* tagsOf(aiOnly.id)).toEqual([["design", "ai"]])
      yield* library.undo(alice, merge.activityId!)
      expect(yield* tagsOf(both.id)).toEqual([["design", "person"], ["ui", "ai"]])
    }))

  it.effect("finds look-alike and one-off tags, and merges or removes them in one change", () =>
    Effect.gen(function*() {
      const library = yield* Library
      yield* library.saveNote(alice, { note: "One", tags: ["design", "javascript", "lonely"] })
      yield* library.saveNote(alice, { note: "Two", tags: ["designs", "java-script", "react"] })
      yield* library.saveNote(alice, { note: "Three", tags: ["design", "javascrpt", "react"] })
      const cleanup = yield* library.tagCleanup("alice")
      expect(cleanup.similar.map((group) => group.map((tag) => tag.name))).toEqual([
        ["design", "designs"],
        ["javascript", "java-script", "javascrpt"]
      ])
      expect(cleanup.rare.map((tag) => tag.name)).toEqual(["lonely"])

      const merge = yield* library.mergeTags(alice, ["java-script", "javascrpt"], "javascript")
      expect(merge.summary).toBe("Merged 2 tags into “javascript”")
      expect((yield* library.listTags("alice")).find((tag) => tag.name === "javascript")?.personCount).toBe(3)
      yield* library.undo(alice, merge.activityId!)
      expect((yield* library.listTags("alice")).map((tag) => tag.name)).toContain("javascrpt")

      const removed = yield* library.deleteTags(alice, ["lonely", "react"])
      expect(removed.summary).toBe("Removed 2 tags from 3 items")
      expect((yield* library.listTags("alice")).map((tag) => tag.name)).not.toContain("react")
      expect((yield* Effect.flip(library.deleteTags(alice, ["nope"])))._tag).toBe("NotFound")
    }))

  it.effect("undoes a save by moving it to the trash, and redoes it", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const { item, change } = yield* library.saveLink(agent("alice", "Useful for the report"), { url: "https://example.com/a" })
      yield* library.undo(alice, change.activityId!)
      expect((yield* library.getItem("alice", item.id)).state).toBe("trashed")
      const undone = (yield* library.listActivity("alice", {})).entries
      expect(undone).toHaveLength(1)
      expect(undone[0]).toMatchObject({ action: "save", canUndo: false, canRedo: true })
      yield* Effect.flip(library.undo(alice, change.activityId!))
      yield* library.redo(alice, change.activityId!)
      expect((yield* library.getItem("alice", item.id)).state).toBe("active")
      const { entries } = yield* library.listActivity("alice", {})
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({
        actorKind: "agent", clientName: "Claude Code", reason: "Useful for the report", canUndo: true, canRedo: false, undoneAt: null
      })
      // Undo and redo toggle the one entry, as many times as you like.
      yield* library.undo(alice, change.activityId!)
      expect((yield* library.getItem("alice", item.id)).state).toBe("trashed")
    }))

  it.effect("undo restores only what the change touched", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const { item } = yield* library.saveNote(alice, { note: "# Groceries\nmilk" })
      expect(item.title).toBe("Groceries")
      const rename = yield* library.updateItem(alice, item.id, { title: "Shopping", addTags: ["home"] })
      yield* library.updateItem(alice, item.id, { note: "milk, eggs" })
      yield* library.undo(alice, rename.change.activityId!)
      const after = yield* library.getItem("alice", item.id)
      expect(after.title).toBe("Groceries")
      expect(after.tags).toEqual([])
      expect(after.note).toBe("milk, eggs")
    }))

  it.effect("deleting a folder moves its contents up, and undo puts them back", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const work = (yield* library.createFolder(alice, { name: "Work" })).folder
      const design = (yield* library.createFolder(alice, { name: "Design", parentId: work.id })).folder
      const { item } = yield* library.saveLink(alice, { url: "https://example.com/figma", folderId: design.id })
      const removed = yield* library.deleteFolder(alice, design.id)
      expect((yield* library.getItem("alice", item.id)).folderId).toBe(work.id)
      expect((yield* library.listFolders("alice")).map((f) => f.name)).toEqual(["Work"])
      yield* library.undo(alice, removed.activityId!)
      expect((yield* library.getItem("alice", item.id)).folderId).toBe(design.id)
      expect((yield* library.listFolders("alice")).find((f) => f.id === design.id)?.parentId).toBe(work.id)
    }))

  it.effect("makes a folder path with its missing parents in one change, and files by path", () =>
    Effect.gen(function*() {
      const library = yield* Library
      yield* library.createFolder(alice, { name: "Work" })
      const made = yield* library.createFolder(alice, { name: "work/design/type" })
      expect(made.change.summary).toBe("Created the folder “design/type”")
      const { item } = yield* library.saveNote(alice, { note: "kerning", folderId: "Work/Design/Type" })
      expect((yield* library.getItem("alice", item.id)).folderPath).toBe("Work/design/type")
      yield* library.updateItems(alice, [item.id], { folderId: "/" })
      expect((yield* library.getItem("alice", item.id)).folderPath).toBeNull()
      yield* library.undo(alice, made.change.activityId!)
      expect((yield* library.listFolders("alice")).map((f) => f.name)).toEqual(["Work"])
    }))

  it.effect("won't put a folder inside itself or next to a twin", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const a = (yield* library.createFolder(alice, { name: "A" })).folder
      const b = (yield* library.createFolder(alice, { name: "B", parentId: a.id })).folder
      expect((yield* Effect.flip(library.updateFolder(alice, a.id, { parentId: b.id })))._tag).toBe("BadRequest")
      expect((yield* Effect.flip(library.createFolder(alice, { name: "a" })))._tag).toBe("Conflict")
    }))

  it.effect("a smart folder shows what its search matches and stays up to date", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const work = (yield* library.createFolder(alice, { name: "Work" })).folder
      const made = yield* library.createFolder(alice, { name: "Design reads", query: "  tag:design   folder:work " })
      expect(made.folder.query).toBe("tag:design folder:work")
      expect(made.change.summary).toBe("Created the smart folder “Design reads”")
      const a = (yield* library.saveLink(alice, { url: "https://a.example.com", tags: ["design"], folderId: work.id })).item
      yield* library.saveLink(alice, { url: "https://b.example.com", tags: ["design"] })
      yield* library.saveNote(alice, { note: "fonts", folderId: work.id })
      const shown = yield* library.search("alice", { query: "", folderId: made.folder.id })
      expect(shown.items.map((item) => item.id)).toEqual([a.id])
      expect((yield* library.listFolders("alice")).find((f) => f.id === made.folder.id)?.itemCount).toBe(1)
      // By path too, and more words narrow it.
      expect((yield* library.search("alice", { query: "nothing-like-this", folderId: "Design reads" })).total).toBe(0)
      // Archived items leave it, unless its search asks for them.
      yield* library.updateItem(alice, a.id, { archived: true })
      expect((yield* library.search("alice", { query: "", folderId: made.folder.id })).total).toBe(0)
      const edited = yield* library.updateFolder(alice, made.folder.id, { query: "tag:design is:archived" })
      expect(edited.change.summary).toBe("Changed the search in the smart folder “Design reads” to “tag:design is:archived”")
      expect((yield* library.search("alice", { query: "", folderId: made.folder.id })).items.map((item) => item.id)).toEqual([a.id])
      // More filters narrow it and never widen it.
      expect((yield* library.search("alice", { query: "type:note", folderId: made.folder.id })).total).toBe(0)
      expect((yield* library.search("alice", { query: "is:active", folderId: made.folder.id })).total).toBe(0)
      yield* library.undo(alice, edited.change.activityId!)
      expect((yield* library.listFolders("alice")).find((f) => f.id === made.folder.id)?.query).toBe("tag:design folder:work")
    }))

  it.effect("nothing can be filed in a smart folder", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const smart = (yield* library.createFolder(alice, { name: "Unread", query: "type:link" })).folder
      expect((yield* Effect.flip(library.saveNote(alice, { note: "x", folderId: smart.id })))._tag).toBe("BadRequest")
      expect((yield* Effect.flip(library.createFolder(alice, { name: "Inside", parentId: smart.id })))._tag).toBe("BadRequest")
      expect((yield* Effect.flip(library.createFolder(alice, { name: "Empty", query: "   " })))._tag).toBe("BadRequest")
      expect((yield* Effect.flip(library.createFolder(alice, { name: "unread/Inside" })))._tag).toBe("BadRequest")
      yield* library.saveLink(alice, { url: "https://gone.example.com" }).pipe(
        Effect.flatMap(({ item }) => library.updateItem(alice, item.id, { archived: true }))
      )
      // A smart folder without `is:` shows active items, and `is:archived` can't widen it.
      expect((yield* library.search("alice", { query: "is:archived", folderId: smart.id })).total).toBe(0)
      const plain = (yield* library.createFolder(alice, { name: "Plain" })).folder
      expect((yield* Effect.flip(library.updateFolder(alice, plain.id, { query: "tag:x" })))._tag).toBe("BadRequest")
      const removed = yield* library.deleteFolder(alice, smart.id)
      expect(removed.summary).toBe("Deleted the smart folder “Unread”")
      yield* library.undo(alice, removed.activityId!)
      expect((yield* library.listFolders("alice")).find((f) => f.id === smart.id)?.query).toBe("type:link")
    }))

  it.effect("bulk moves and tags, undone in one step", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const folder = (yield* library.createFolder(alice, { name: "Later" })).folder
      const a = (yield* library.saveLink(alice, { url: "https://a.example.com" })).item
      const b = (yield* library.saveLink(alice, { url: "https://b.example.com" })).item
      const change = yield* library.updateItems(alice, [a.id, b.id], { folderId: folder.id, addTags: ["queue"] })
      expect(change.summary).toBe("Moved 2 items to “Later”. Tagged 2 items queue")
      yield* library.undo(alice, change.activityId!)
      const items = yield* library.getItems("alice", [a.id, b.id])
      expect(items.every((item) => item.folderId === null && item.tags.length === 0)).toBe(true)
    }))

  it.effect("queues items to read later, finds them with is:later, and marks them read", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const a = (yield* library.saveLink(alice, { url: "https://a.example.com" })).item
      const b = (yield* library.saveNote(alice, { title: "Long read", note: "words" })).item
      expect(a.readLaterAt).toBeNull()
      const queued = yield* library.updateItems(alice, [a.id, b.id], { readLater: true })
      expect(queued.summary).toBe("Added 2 items to Read later")
      const later = (query: string) => library.search("alice", { query }).pipe(Effect.map((page) => page.items.map((i) => i.id).toSorted()))
      expect(yield* later("is:later")).toEqual([a.id, b.id].toSorted())
      expect(yield* later("is:later long")).toEqual([b.id])
      expect((yield* library.search("bob", { query: "is:later" })).total).toBe(0)

      const read = yield* library.updateItem(alice, a.id, { readLater: false })
      expect(read.change.summary).toBe("Marked “https://a.example.com/” as read")
      expect(read.item.readLaterAt).toBeNull()
      yield* library.undo(alice, read.change.activityId!)
      expect(yield* later("is:later")).toEqual([a.id, b.id].toSorted())

      // Archiving takes an item out of the queue.
      yield* library.updateItem(alice, b.id, { archived: true })
      yield* library.updateItem(alice, b.id, { archived: false })
      expect(yield* later("is:later")).toEqual([a.id])

      // Archived and trashed items stay out of the queue.
      yield* library.updateItem(alice, b.id, { archived: true })
      expect((yield* Effect.flip(library.updateItem(alice, b.id, { readLater: true })))._tag).toBe("BadRequest")
      expect((yield* Effect.flip(library.updateItems(alice, [b.id], { readLater: true })))._tag).toBe("BadRequest")
      expect(yield* later("is:archived is:later")).toEqual([])
    }))

  it.effect("pins items, finds them with is:pinned, keeps the pin through archiving, and undoes", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const a = (yield* library.saveLink(alice, { url: "https://a.example.com" })).item
      const b = (yield* library.saveNote(alice, { title: "Pinned note", note: "words" })).item
      expect(a.pinnedAt).toBeNull()
      const pinned = yield* library.updateItems(alice, [a.id, b.id], { pinned: true })
      expect(pinned.summary).toBe("Pinned 2 items")
      const ids = (query: string) => library.search("alice", { query }).pipe(Effect.map((page) => page.items.map((i) => i.id).toSorted()))
      expect(yield* ids("is:pinned")).toEqual([a.id, b.id].toSorted())
      expect(yield* ids("is:pinned note")).toEqual([b.id])
      expect((yield* library.search("bob", { query: "is:pinned" })).total).toBe(0)

      // Pinning again keeps the first pin's time.
      const first = (yield* library.getItem("alice", a.id)).pinnedAt
      expect((yield* library.updateItem(alice, a.id, { pinned: true })).item.pinnedAt).toBe(first)

      const unpinned = yield* library.updateItem(alice, a.id, { pinned: false })
      expect(unpinned.change.summary).toBe("Unpinned “https://a.example.com/”")
      expect(yield* ids("is:pinned")).toEqual([b.id])
      yield* library.undo(alice, unpinned.change.activityId!)
      expect(yield* ids("is:pinned")).toEqual([a.id, b.id].toSorted())

      // Archived items keep their pin, and smart folders can use it.
      yield* library.updateItem(alice, b.id, { archived: true })
      expect(yield* ids("is:archived is:pinned")).toEqual([b.id])
      const folder = (yield* library.createFolder(alice, { name: "Favourites", query: "is:pinned" })).folder
      expect(yield* library.search("alice", { query: "", folderId: folder.id }).pipe(Effect.map((page) => page.items.map((i) => i.id)))).toEqual([a.id])
    }))

  it.effect("keeps Tags by AI apart and promotes them", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const { item } = yield* library.saveLink(alice, { url: "https://example.com/ai", tags: ["mine"] })
      yield* library.addAiTags("alice", item.id, ["ai-agents", "mine"])
      expect((yield* library.listTags("alice"))).toEqual([
        { name: "ai-agents", personCount: 0, aiCount: 1 },
        { name: "mine", personCount: 1, aiCount: 0 }
      ])
      yield* library.promoteTag(alice, "ai-agents")
      expect((yield* library.getItem("alice", item.id)).tags).toEqual([
        { name: "ai-agents", addedBy: "person" },
        { name: "mine", addedBy: "person" }
      ])
    }))

  it.effect("trashes, restores, deletes for good and purges after 30 days", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const a = (yield* library.saveNote(alice, { note: "a" })).item
      const b = (yield* library.saveNote(alice, { note: "b" })).item
      yield* library.trashItems(alice, [a.id, b.id])
      yield* library.restoreItems(alice, [a.id])
      expect((yield* Effect.flip(library.deleteForever(alice, [a.id])))._tag).toBe("BadRequest")
      yield* TestClock.adjust("29 days")
      expect(yield* library.purgeExpiredTrash).toBe(0)
      yield* TestClock.adjust("2 days")
      expect(yield* library.purgeExpiredTrash).toBe(1)
      expect((yield* Effect.flip(library.getItem("alice", b.id)))._tag).toBe("NotFound")
      expect((yield* library.listActivity("alice", {})).entries[0]).toMatchObject({ action: "purge", actorKind: "system" })
    }))

  it.effect("finds items and changes by the short ids the CLI shows", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const sql = yield* SqlClient.SqlClient
      const { item: a } = yield* library.saveNote(alice, { note: "first" })
      const { item: b, change } = yield* library.saveNote(alice, { note: "second" })
      const short = (id: string) => id.slice(-8)

      expect((yield* library.getItem("alice", short(a.id).toUpperCase())).id).toBe(a.id)
      yield* library.updateItems(alice, [short(a.id), b.id], { addTags: ["both"] })
      expect((yield* library.getItem("alice", b.id)).tags.map((t) => t.name)).toEqual(["both"])
      yield* library.undo(alice, short(change.activityId!))
      expect((yield* library.getItem("alice", b.id)).state).toBe("trashed")
      // A short id never reaches into someone else's library.
      expect((yield* Effect.flip(library.getItem("bob", short(a.id))))._tag).toBe("NotFound")

      // Two ids with the same ending can't be told apart by it.
      yield* sql`PRAGMA foreign_keys = OFF`
      yield* sql`UPDATE items SET id = ${`${a.id.slice(0, -12)}0000aaaabbbb`} WHERE id = ${a.id}`
      yield* sql`UPDATE items SET id = ${`${b.id.slice(0, -12)}1111aaaabbbb`} WHERE id = ${b.id}`
      const ambiguous = yield* Effect.flip(library.getItem("alice", "aaaabbbb"))
      expect(ambiguous.message).toBe("More than one item ends in aaaabbbb. Use the full id.")
    }))

  it.effect("finds related items by meaning, closest first, skipping far and inactive ones", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const save = (note: string) => library.saveNote(alice, { note }).pipe(Effect.map((r) => r.item.id))
      const [main, close, closer, far, archived] = yield* Effect.all([
        save("main"), save("close"), save("closer"), save("far"), save("archived")
      ])
      const embed = (itemId: string, userId: string, ...vectors: Array<Array<number>>) =>
        replaceChunks({ userId, itemId, model: "m", vectors })
      yield* embed(main, "alice", [1, 0, 0], [0.8, 0.2, 0])
      yield* embed(close, "alice", [0.7, 0.7, 0])
      yield* embed(closer, "alice", [1, 0.1, 0])
      yield* embed(far, "alice", [0, 0, 1])
      yield* embed(archived, "alice", [1, 0, 0])
      yield* library.updateItem(alice, archived, { archived: true })
      const { item: bobs } = yield* library.saveNote(bob, { note: "bob's" })
      yield* embed(bobs.id, "bob", [1, 0, 0])

      const related = yield* library.related("alice", main)
      expect(related.map((item) => item.id)).toEqual([closer, close])
      // A shared tag doesn't bring back an item its meaning ruled out.
      yield* library.updateItems(alice, [main, far], { addTags: ["shared"] })
      expect((yield* library.related("alice", far)).map((item) => item.id)).toEqual([])
      expect((yield* Effect.flip(library.related("bob", main)))._tag).toBe("NotFound")
    }))

  it.effect("leaves out what isn't close enough for Cloudflare's model, which puts everything near", () =>
    Effect.gen(function*() {
      const library = yield* Library
      // Distances the model gives: a right answer, the farthest right ones, and an unrelated text.
      const at = (distance: number) => [1 - distance, Math.sqrt(1 - (1 - distance) ** 2), 0]
      const saved = new Map<string, string>()
      for (const distance of [0, 0.21, 0.33, 0.37, 0.45]) {
        const { item } = yield* library.saveNote(alice, { note: `at ${distance}` })
        yield* replaceChunks({ userId: "alice", itemId: item.id, model: EMBEDDING_MODEL, vectors: [at(distance)] })
        saved.set(item.id, item.note)
      }
      const found = yield* searchItems("alice", { query: "river" }, { model: EMBEDDING_MODEL, vector: [1, 0, 0] })
      expect(found.items.map(({ id }) => saved.get(id))).toEqual(["at 0", "at 0.21", "at 0.33"])
      const [main] = saved.keys()
      expect((yield* library.related("alice", main!)).map(({ id }) => saved.get(id))).toEqual(["at 0.21"])
    }))

  it.effect("reads vectors once, then only the ones that changed", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const sql = yield* SqlClient.SqlClient
      const save = (note: string) => library.saveNote(alice, { note }).pipe(Effect.map((r) => r.item.id))
      const [main, a, b] = yield* Effect.all([save("main"), save("a"), save("b")])
      const embed = (itemId: string, vector: Array<number>) => replaceChunks({ userId: "alice", itemId, model: "m", vectors: [vector] })
      const related = library.related("alice", main).pipe(Effect.map((items) => items.map(({ id }) => id)))
      yield* embed(main, [1, 0, 0])
      yield* embed(a, [1, 0.1, 0])
      expect(yield* related).toEqual([a])

      // New and changed ones count from the next look on.
      yield* embed(b, [1, 0.05, 0])
      expect(yield* related).toEqual([b, a])
      yield* embed(b, [0, 0, 1])
      expect(yield* related).toEqual([a])
      // A change that didn't go through doesn't.
      yield* Effect.ignore(sql.withTransaction(Effect.andThen(embed(a, [0, 0, 1]), Effect.fail("no"))))
      expect(yield* related).toEqual([a])

      // Behind Aruvi's back, so this shows that nothing is read again.
      yield* sql`DELETE FROM chunks WHERE item_id = ${a}`
      expect(yield* related).toEqual([a])
    }))

  it.effect("looks through as many items by meaning as a filter needs", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const sql = yield* SqlClient.SqlClient
      const { item: main } = yield* library.saveNote(alice, { note: "main" })
      const { item: last } = yield* library.saveNote(alice, { note: "last" })
      yield* replaceChunks({ userId: "alice", itemId: main.id, model: "m", vectors: [[1, 0, 0]] })
      yield* replaceChunks({ userId: "alice", itemId: last.id, model: "m", vectors: [[1, 0.8, 0]] })
      // More than one page to read, all closer than the only active one.
      const vector = new Uint8Array(Float32Array.of(1, 0, 0).buffer)
      yield* sql`
        WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2500)
        INSERT INTO items (id, user_id, type, title, source, state, saved_at, created_at, updated_at) SELECT 'archived-' || i, 'alice', 'note', '', 'web', 'archived', 0, 0, 0 FROM n
      `
      yield* sql`INSERT INTO chunks (item_id, user_id, model, embedding) SELECT id, 'alice', 'm', ${vector} FROM items WHERE id LIKE 'archived-%'`
      expect((yield* library.related("alice", main.id)).map(({ id }) => id)).toEqual([last.id])
    }))

  it.effect("falls back to shared tags when an item has no embeddings", () =>
    Effect.gen(function*() {
      const library = yield* Library
      const { item: main } = yield* library.saveNote(alice, { note: "main", tags: ["a", "b"] })
      const { item: one } = yield* library.saveNote(alice, { note: "one", tags: ["a"] })
      const { item: two } = yield* library.saveNote(alice, { note: "two", tags: ["a", "b"] })
      yield* library.saveNote(alice, { note: "none", tags: ["c"] })
      yield* library.saveNote(bob, { note: "bob's", tags: ["a", "b"] })
      expect((yield* library.related("alice", main.id)).map((item) => item.id)).toEqual([two.id, one.id])
      expect(yield* library.related("alice", main.id, 1)).toHaveLength(1)
    }))
})

describe("Library search", () => {
  // The clock is set before the layers start, so their timers don't replay decades.
  it.effect("searches words and filters", () =>
    Effect.andThen(TestClock.setTime(Date.parse("2026-06-01T00:00:00Z")), Effect.gen(function*() {
      const library = yield* Library
      const work = (yield* library.createFolder(alice, { name: "Work" })).folder
      const sub = (yield* library.createFolder(alice, { name: "Specs", parentId: work.id })).folder
      yield* library.saveNote(alice, { title: "Design systems", note: "tokens and themes", tags: ["design"], folderId: sub.id })
      yield* library.saveNote(alice, { title: "Garden", note: "tomatoes" })
      const archived = (yield* library.saveNote(alice, { title: "Old design", note: "archived thing" })).item
      yield* library.updateItem(alice, archived.id, { archived: true })
      yield* library.saveNote(bob, { title: "Bob's design notes", note: "private" })

      const titles = (query: string) => library.search("alice", { query }).pipe(Effect.map((page) => page.items.map((i) => i.title)))
      expect(yield* titles("design")).toEqual(["Design systems"])
      expect(yield* titles("desi")).toEqual(["Design systems"])
      expect(yield* titles("tag:design")).toEqual(["Design systems"])
      expect(yield* titles("folder:work")).toEqual(["Design systems"])
      expect(yield* titles("folder:work/specs")).toEqual(["Design systems"])
      expect(yield* titles("folder:specs")).toEqual(["Design systems"])
      expect(yield* titles("folder:garden/specs")).toEqual([])
      expect((yield* library.search("alice", { query: "", folderId: "Work/Specs" })).total).toBe(1)
      expect((yield* Effect.flip(library.search("alice", { query: "", folderId: "nowhere" }))).message).toBe("There's no folder called “nowhere”.")
      expect(yield* titles("type:note tomatoes")).toEqual(["Garden"])
      expect(yield* titles("is:archived")).toEqual(["Old design"])
      expect(yield* titles("before:2000")).toEqual([])
      expect(yield* titles(`"tokens and"`)).toEqual(["Design systems"])
      expect(yield* titles("a\"b*(")).toEqual([])

      // A `-` leaves out what a filter matches, and is:untagged and is:unfiled find what's missing.
      yield* library.saveLink(alice, { url: "https://github.com/effect", title: "Effect repo", tags: ["code"] })
      const sorted = (query: string) => titles(query).pipe(Effect.map((t) => t.toSorted()))
      expect(yield* sorted("-tag:design")).toEqual(["Effect repo", "Garden"])
      expect(yield* sorted("-tag:design -tag:code")).toEqual(["Garden"])
      expect(yield* sorted("-folder:work")).toEqual(["Effect repo", "Garden"])
      expect(yield* sorted("-site:www.github.com")).toEqual(["Design systems", "Garden"])
      expect(yield* sorted("-type:note")).toEqual(["Effect repo"])
      expect(yield* sorted("is:untagged")).toEqual(["Garden"])
      expect(yield* sorted("-is:untagged")).toEqual(["Design systems", "Effect repo"])
      expect(yield* sorted("is:unfiled")).toEqual(["Effect repo", "Garden"])
      expect(yield* sorted("-is:unfiled")).toEqual(["Design systems"])
      expect(yield* sorted("is:archived is:untagged")).toEqual(["Old design"])
      // Dates and states can't be turned around, so they're words.
      expect(yield* titles("-is:archived")).toEqual([])
      expect(parseSearch("-before:2026").words).toEqual(["-before:2026"])
      // A smart folder's `-` filters hold too, and a query can't undo them.
      const notDesign = (yield* library.createFolder(alice, { name: "Not design", query: "-tag:design" })).folder
      const inFolder = (query: string) =>
        library.search("alice", { query, folderId: notDesign.id }).pipe(Effect.map((page) => page.items.map((i) => i.title).toSorted()))
      expect(yield* inFolder("")).toEqual(["Effect repo", "Garden"])
      expect(yield* inFolder("tag:design")).toEqual([])
      expect(yield* inFolder("is:untagged")).toEqual(["Garden"])
      // Removing a chip takes away only its own filter.
      expect(removeFilter("-tag:code tag:code", "-tag", "code")).toBe("tag:code")
      expect(removeFilter("a -site:youtu.be site:youtube.com", "-site", "youtube.com")).toBe("a site:youtube.com")
    }).pipe(Effect.provide(TestLibrary))))

  it.effect("lists in each order, a page at a time, and hands back every id in that order", () =>
    Effect.andThen(TestClock.setTime(Date.parse("2026-06-01T00:00:00Z")), Effect.gen(function*() {
      const library = yield* Library
      const banana = (yield* library.saveLink(alice, { url: "https://alpha.com/b", title: "Banana", note: "fruit" })).item
      yield* TestClock.adjust("1 minute")
      yield* library.saveLink(alice, { url: "https://zeta.com/a", title: "apple", note: "fruit" })
      yield* TestClock.adjust("1 minute")
      yield* library.saveNote(alice, { title: "Cherry", note: "fruit" })
      yield* TestClock.adjust("1 minute")
      yield* library.updateItem(alice, banana.id, { note: "ripe fruit" })

      const titles = (input: Omit<Parameters<typeof library.search>[1], "query"> & { query?: string }) =>
        library.search("alice", { query: "", ...input }).pipe(Effect.map((page) => page.items.map((i) => i.title)))
      expect(yield* titles({})).toEqual(["Cherry", "apple", "Banana"])
      expect(yield* titles({ sort: "oldest" })).toEqual(["Banana", "apple", "Cherry"])
      // Case doesn't count: a byte order would put "apple" last.
      expect(yield* titles({ sort: "title" })).toEqual(["apple", "Banana", "Cherry"])
      // By the site's address; a note without one goes last.
      expect(yield* titles({ sort: "site" })).toEqual(["Banana", "apple", "Cherry"])
      expect(yield* titles({ sort: "updated" })).toEqual(["Banana", "Cherry", "apple"])
      // A sort beats relevance for words too, and pages follow it.
      expect(yield* titles({ query: "fruit", sort: "oldest" })).toEqual(["Banana", "apple", "Cherry"])
      expect(yield* titles({ sort: "title", offset: 1, limit: 1 })).toEqual(["Banana"])

      const all = yield* library.search("alice", { query: "fruit", sort: "title" })
      expect(yield* library.searchIds("alice", { query: "fruit", sort: "title" })).toEqual(all.items.map((i) => i.id))
      expect(yield* library.searchIds("bob", { query: "" })).toEqual([])
    }).pipe(Effect.provide(TestLibrary))))

  // Search text goes straight into SQLite's full-text syntax, so no query may break it.
  const token = Schema.Union([
    Schema.Literals(['"', "*", "(", ")", "-", "+", "^", ":", "NOT", "AND", "OR", "NEAR", "NEAR(", "tag:", "folder:\"", "before:2026-13", "type:pdf", "is:trashed", "site:", "-tag:a", "-folder:\"", "-site:", "-is:untagged", "is:unfiled", "-type:pdf", "-before:2026"]),
    Schema.String
  ])
  layer(TestLibrary)((it) => {
    it.effect.prop("never fails on what someone types", [Schema.Array(token)], ([tokens]) =>
      Effect.gen(function*() {
        const library = yield* Library
        yield* library.saveNote(alice, { note: "tokens and themes" })
        yield* library.search("alice", { query: tokens.join(" ") })
      }))
  })
})

describe("saving a web address", () => {
  const label = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{0,7}$/))
  const param = Schema.Tuple([Schema.String.check(Schema.isPattern(/^[a-z]{1,6}$/)), Schema.String])
  const junk = Schema.Literals(["utm_source", "UTM_Campaign", "fbclid", "gclid", "mc_eid", "srsltid", "_gl"])

  it.prop(
    "keys a page the same with or without tracking, case, www, fragments and parameter order",
    [Schema.Array(label).check(Schema.isMinLength(2)), Schema.Array(Schema.String), Schema.Array(param), Schema.Array(junk), Schema.String],
    ([labels, path, params, tracking, fragment]) => {
      const host = labels.join(".")
      const pathname = path.map((segment) => encodeURIComponent(segment.toWellFormed())).join("/")
      const query = (pairs: ReadonlyArray<readonly [string, string]>) =>
        pairs.length === 0 ? "" : `?${new URLSearchParams(pairs.map(([k, v]) => [k, v])).toString()}`
      // One value per name, since the order of repeated names can matter.
      const kept = params.filter(([name], i) =>
        normalizeUrl(`https://a.b/?${name}=1`)?.key === `a.b?${name}=1` && params.findIndex(([other]) => other === name) === i
      )
      const noisy = [...tracking.map((name) => [name, "x"] as const), ...kept.toReversed()]
      const clean = normalizeUrl(`https://${host}/${pathname}${query(kept)}`)
      const dirty = normalizeUrl(`HTTPS://www.${host.toUpperCase()}/${pathname}${query(noisy)}#${encodeURIComponent(fragment.toWellFormed())}`)
      expect(clean).toBeDefined()
      expect(dirty?.key).toBe(clean?.key)
      // Normalizing again changes nothing.
      expect(normalizeUrl(dirty!.url)).toEqual(dirty)
    }
  )
})
