import { expect, layer } from "@effect/vitest"
import { Deferred, Effect, Fiber, Option, Stream } from "effect"
import { TestClock } from "effect/testing"
import { client, signedUp, TestApp } from "./harness.ts"

layer(TestApp.layer(), { buildPerTest: true })("library API", (it) => {
  it.effect("saves, finds, edits, trashes and undoes", () =>
    Effect.gen(function*() {
      const me = yield* signedUp("me@aruvi.test")
      const saved = yield* me.api.items.saveLink({ payload: { url: "http://127.0.0.1:9/recipes/dosa", note: "crispy", tags: ["Food"] } })
      expect(saved.item).toMatchObject({ type: "link", note: "crispy", tags: [{ name: "food", addedBy: "person" }] })
      const id = saved.item.id

      const again = yield* me.api.items.saveLink({ payload: { url: "127.0.0.1:9/recipes/dosa/" } })
      expect(again).toMatchObject({ merged: true, item: { id } })

      const search = (query: { q?: string; folder?: string; state?: "trashed" }) => me.api.items.search({ query })
      expect((yield* search({ q: "tag:food" })).total).toBe(1)
      expect((yield* search({ q: "crispy" })).items[0]?.id).toBe(id)

      const { folder } = yield* me.api.folders.create({ payload: { name: "Kitchen" } })
      const moved = yield* me.api.items.bulk({ payload: { ids: [id], folderId: folder.id } })
      expect(moved.summary).toContain("Kitchen")
      expect((yield* search({ folder: folder.id })).total).toBe(1)

      const trashed = yield* me.api.items.trash({ payload: { ids: [id] } })
      expect((yield* search({})).total).toBe(0)
      expect((yield* search({ state: "trashed" })).total).toBe(1)
      yield* me.api.activity.undo({ params: { id: trashed.activityId! } })
      expect((yield* me.api.items.get({ params: { id } })).state).toBe("active")

      const log = yield* me.api.activity.list({ query: {} })
      expect(log.entries.map((e) => e.action)).toEqual(["undo", "trash", "update", "create-folder", "merge", "save"])
    }))

  it.effect("explains bad input", () =>
    Effect.gen(function*() {
      const me = yield* signedUp("me@aruvi.test")
      const bad = yield* Effect.flip(me.api.items.saveLink({ payload: { url: "not a url" } }))
      expect(bad).toMatchObject({ _tag: "BadRequest", message: "That doesn't look like a web address." })
      expect((yield* Effect.flip(me.api.items.get({ params: { id: "missing" } })))._tag).toBe("NotFound")
      // A body the typed client can't send: the server still answers with a 400.
      expect((yield* me.json("/api/v1/items/links", { method: "POST", body: {} })).status).toBe(400)
    }))

  it.effect("streams changes to the owner's open tabs", () =>
    Effect.gen(function*() {
      const me = yield* signedUp("me@aruvi.test")
      const response = yield* me.fetch("/api/v1/events")
      expect(response.headers["content-type"]).toContain("text/event-stream")
      const connected = yield* Deferred.make<void>()
      const received = yield* response.stream.pipe(
        Stream.decodeText(),
        Stream.scan(() => "", (all: string, text: string) => all + text),
        Stream.tap((all) => all.includes(": connected") ? Deferred.succeed(connected, undefined) : Effect.void),
        Stream.takeUntil((all) => all.includes("event: change")),
        Stream.runLast,
        Effect.timeoutOption("2 seconds"),
        Effect.map((last) => Option.getOrElse(Option.flatten(last), () => "")),
        TestClock.withLive,
        Effect.forkScoped
      )
      yield* Deferred.await(connected)
      yield* me.json("/api/v1/items/notes", { method: "POST", body: { note: "hello" } })
      expect(yield* Fiber.join(received)).toContain('"kind":"items"')
    }))

  it.effect("keeps libraries apart", () =>
    Effect.gen(function*() {
      const me = yield* signedUp("me@aruvi.test")
      const { item } = yield* me.api.items.saveNote({ payload: { note: "mine" } })
      const other = yield* signedUp("other@aruvi.test")
      expect((yield* Effect.flip(other.api.items.get({ params: { id: item.id } })))._tag).toBe("NotFound")
      expect((yield* other.api.items.search({ query: {} })).total).toBe(0)
      expect((yield* (yield* client).fetch("/api/v1/events")).status).toBe(401)
    }))
})
