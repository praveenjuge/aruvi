import { fakeServer } from "@aruvi/core/test/FakeServer"
import { expect, layer } from "@effect/vitest"
import { Effect, Schedule } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { TestClock } from "effect/testing"
import { signedUp, TestApp } from "./harness.ts"

/**
 * A toy embedding: each topic is one dimension, and words that mean the same
 * thing count toward the same topic, so search by meaning can be checked.
 */
const topics: Record<string, number> = { cat: 0, cats: 0, kitten: 0, feline: 0, food: 1, feeding: 1, garden: 2, gardening: 2, tomatoes: 2 }
const dimensions = 8

const embed = (text: string) => {
  const vector = Array.from({ length: dimensions }, (_, index) => index === dimensions - 1 ? 0.1 : 0)
  for (const word of text.toLowerCase().match(/[a-z]+/g) ?? []) {
    const topic = topics[word]
    if (topic !== undefined) vector[topic]! += 1
  }
  return vector
}

/** A tiny OpenAI-compatible server that answers like a model would. */
const fakeProvider = Effect.gen(function*() {
  const requests: Array<{ path: string; body: any }> = []
  const url = yield* fakeServer(Effect.gen(function*() {
    const request = yield* HttpServerRequest.HttpServerRequest
    const path = new URL(request.url, "http://localhost").pathname
    const body = (yield* Effect.orDie(request.json)) as any
    requests.push({ path, body })
    if (request.headers["authorization"] !== "Bearer test-key") {
      return HttpServerResponse.jsonUnsafe({ error: { message: "Incorrect API key provided" } }, { status: 401 })
    }
    if (path === "/v1/embeddings") {
      const inputs: Array<string> = Array.isArray(body.input) ? body.input : [body.input]
      return HttpServerResponse.jsonUnsafe({
        object: "list",
        model: body.model,
        data: inputs.map((input, index) => ({ object: "embedding", index, embedding: embed(input) })),
        usage: { prompt_tokens: 10, total_tokens: 10 }
      })
    }
    if (path === "/v1/chat/completions") {
      const text = JSON.stringify(body.messages)
      const content = body.response_format?.type === "json_schema"
        ? JSON.stringify(
          /cat/i.test(text)
            ? { summary: "A note about looking after a cat at home.", tags: ["Pet Care", "cats", "home", "extra"] }
            : { summary: "Something saved for later.", tags: ["misc"] }
        )
        : "ok"
      return HttpServerResponse.jsonUnsafe({
        id: "chatcmpl-1",
        object: "chat.completion",
        created: 0,
        model: body.model,
        choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
        usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 }
      })
    }
    return HttpServerResponse.text("Not found", { status: 404 })
  }))
  return { url: `${url}/v1`, requests }
})

/** Checks again every 100 real milliseconds, for up to 15 seconds, until `check` gives a value. The app's job worker runs on real time. */
const waitFor = <A, E>(check: Effect.Effect<A | undefined, E>) =>
  check.pipe(
    Effect.filterOrFail((value): value is A => value !== undefined, () => "not yet" as const),
    Effect.retry({ schedule: Schedule.spaced("100 millis"), while: (error) => error === "not yet", times: 150 }),
    TestClock.withLive
  )

const setup = (url: string, apiKey: string) => ({
  provider: "openai-compatible" as const,
  baseUrl: url,
  chatModel: "fake-chat",
  apiKey,
  embedding: { provider: "openai-compatible" as const, baseUrl: url, model: "fake-embed", apiKey }
})

layer(TestApp.layer(), { buildPerTest: true })("AI", (it) => {
  it.effect("refuses a setup the provider rejects, and never saves it", () =>
    Effect.gen(function*() {
      const provider = yield* fakeProvider
      const admin = yield* signedUp("admin@aruvi.test")
      const refused = yield* Effect.flip(admin.api.admin.setAi({ payload: setup(provider.url, "wrong-key") }))
      expect(refused._tag).toBe("BadRequest")
      expect(refused.message).toContain("API key")
      expect((yield* admin.api.admin.ai()).setup).toBeNull()
    }))

  it.effect("summarizes, tags and embeds new items, and finds them by meaning", () =>
    Effect.gen(function*() {
      const provider = yield* fakeProvider
      const admin = yield* signedUp("admin@aruvi.test")
      const before = yield* admin.api.items.saveNote({
        payload: { note: "Saved before AI was set up. Mostly about gardening and growing tomatoes in pots." }
      })

      const saved = yield* admin.api.admin.setAi({ payload: setup(provider.url, "test-key") })
      expect(saved.setup).toMatchObject({
        provider: "openai-compatible",
        chatModel: "fake-chat",
        hasApiKey: true,
        embedding: { model: "fake-embed", dimensions, hasApiKey: true }
      })
      expect(JSON.stringify(saved)).not.toContain("test-key")

      const note = yield* admin.api.items.saveNote({
        payload: { note: "Feeding schedule for the cat: wet food in the morning, dry food at night, fresh water always." }
      })
      const id = note.item.id
      const item = (id: string) => admin.api.items.get({ params: { id } })
      const search = (q: string) => admin.api.items.search({ query: { q } })

      const enriched = yield* waitFor(Effect.map(item(id), (got) => got.summary !== null && got.tags.length > 0 ? got : undefined))
      expect(enriched.summary).toBe("A note about looking after a cat at home.")
      // At most three tags, lowercase with hyphens, marked as added by AI.
      expect(enriched.tags.map((tag) => [tag.name, tag.addedBy])).toEqual([
        ["cats", "ai"],
        ["home", "ai"],
        ["pet-care", "ai"]
      ])

      // The item saved earlier is caught up by the backfill.
      yield* waitFor(Effect.map(item(before.item.id), (got) => got.summary ?? undefined))

      // "kitten" isn't in the note, but it means the same thing as "cat".
      const found = yield* waitFor(Effect.map(search("kitten"), (page) => page.total > 0 ? page : undefined))
      expect(found.items[0]?.id).toBe(id)
      // No `dimensions` parameter, which many embedding servers reject.
      expect(provider.requests.filter((r) => r.path === "/v1/embeddings").every((r) => !("dimensions" in r.body))).toBe(true)
      // Keyword search still works as before.
      expect((yield* search("tomatoes")).items[0]?.id).toBe(before.item.id)

      const overview = yield* admin.api.admin.ai()
      expect(overview.usage.find((row) => row.kind === "summary")?.requests).toBeGreaterThanOrEqual(2)
    }))

  it.effect("lets a person bring their own provider, and only admins set the default", () =>
    Effect.gen(function*() {
      const provider = yield* fakeProvider
      yield* signedUp("admin@aruvi.test")
      const member = yield* signedUp("member@aruvi.test")
      expect((yield* Effect.flip(member.api.admin.ai()))._tag).toBe("Forbidden")
      expect(yield* member.api.me.ai()).toEqual({ own: null, usesDefault: false, defaultAvailable: false })

      const mine = yield* member.api.me.setAi({ payload: { ...setup(provider.url, "test-key"), embedding: null } })
      expect(mine.own).toMatchObject({ chatModel: "fake-chat", embedding: null })

      // A form can leave the key out to keep the stored one.
      const { apiKey: _, ...withoutKey } = setup(provider.url, "test-key")
      const kept = yield* member.api.me.setAi({ payload: { ...withoutKey, chatModel: "fake-chat-2", embedding: null } })
      expect(kept.own).toMatchObject({ chatModel: "fake-chat-2", hasApiKey: true })

      const cleared = yield* member.api.me.clearAi()
      expect(cleared.own).toBeNull()
    }))
})
