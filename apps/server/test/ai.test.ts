import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { type Client, makeTestApp } from "./harness.ts"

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
const startFakeProvider = () => {
  const requests: Array<{ path: string; body: any }> = []
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname
      const body = await request.json() as any
      requests.push({ path, body })
      if (request.headers.get("authorization") !== "Bearer test-key") {
        return Response.json({ error: { message: "Incorrect API key provided" } }, { status: 401 })
      }
      if (path === "/v1/embeddings") {
        const inputs: Array<string> = Array.isArray(body.input) ? body.input : [body.input]
        return Response.json({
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
        return Response.json({
          id: "chatcmpl-1",
          object: "chat.completion",
          created: Math.floor(Date.now() / 1000),
          model: body.model,
          choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
          usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 }
        })
      }
      return new Response("Not found", { status: 404 })
    }
  })
  return { url: `http://127.0.0.1:${server.port}/v1`, requests, stop: () => server.stop(true) }
}

const waitFor = async <T>(check: () => Promise<T | undefined>, ms = 15_000) => {
  const until = Date.now() + ms
  while (Date.now() < until) {
    const value = await check()
    if (value !== undefined) return value
    await Bun.sleep(100)
  }
  throw new Error("Timed out waiting")
}

describe("AI", () => {
  let provider: ReturnType<typeof startFakeProvider>
  let app: ReturnType<typeof makeTestApp>
  let admin: Client
  beforeAll(() => {
    provider = startFakeProvider()
  })
  afterAll(() => provider.stop())
  beforeEach(async () => {
    app = makeTestApp()
    admin = app.client()
    await admin.signUp("admin@aruvi.test")
  })
  afterEach(() => app.close())

  const setup = (apiKey: string) => ({
    provider: "openai-compatible",
    baseUrl: provider.url,
    chatModel: "fake-chat",
    apiKey,
    embedding: { provider: "openai-compatible", baseUrl: provider.url, model: "fake-embed", apiKey }
  })

  it("refuses a setup the provider rejects, and never saves it", async () => {
    const refused = await admin.json("/api/v1/admin/ai", { method: "PUT", body: setup("wrong-key") })
    expect(refused.status).toBe(400)
    expect(refused.body.message).toContain("API key")
    expect((await admin.json("/api/v1/admin/ai")).body.setup).toBeNull()
  })

  it("summarizes, tags and embeds new items, and finds them by meaning", async () => {
    const before = await admin.json("/api/v1/items/notes", {
      method: "POST",
      body: { note: "Saved before AI was set up. Mostly about gardening and growing tomatoes in pots." }
    })

    const saved = await admin.json("/api/v1/admin/ai", { method: "PUT", body: setup("test-key") })
    expect(saved.status).toBe(200)
    expect(saved.body.setup).toMatchObject({
      provider: "openai-compatible",
      chatModel: "fake-chat",
      hasApiKey: true,
      embedding: { model: "fake-embed", dimensions, hasApiKey: true }
    })
    expect(JSON.stringify(saved.body)).not.toContain("test-key")

    const note = await admin.json("/api/v1/items/notes", {
      method: "POST",
      body: { note: "Feeding schedule for the cat: wet food in the morning, dry food at night, fresh water always." }
    })
    const id = note.body.item.id

    const item = await waitFor(async () => {
      const got = (await admin.json(`/api/v1/items/${id}`)).body
      return got.summary !== null && got.tags.length > 0 ? got : undefined
    })
    expect(item.summary).toBe("A note about looking after a cat at home.")
    // At most three tags, lowercase with hyphens, marked as added by AI.
    expect(item.tags.map((tag: any) => [tag.name, tag.addedBy])).toEqual([
      ["cats", "ai"],
      ["home", "ai"],
      ["pet-care", "ai"]
    ])

    // The item saved earlier is caught up by the backfill.
    await waitFor(async () => (await admin.json(`/api/v1/items/${before.body.item.id}`)).body.summary ?? undefined)

    // "kitten" isn't in the note, but it means the same thing as "cat".
    const found = await waitFor(async () => {
      const page = (await admin.json("/api/v1/items?q=kitten")).body
      return page.total > 0 ? page : undefined
    })
    expect(found.items[0].id).toBe(id)
    // No `dimensions` parameter, which many embedding servers reject.
    expect(provider.requests.filter((r) => r.path === "/v1/embeddings").every((r) => !("dimensions" in r.body))).toBe(true)
    // Keyword search still works as before.
    expect((await admin.json("/api/v1/items?q=tomatoes")).body.items[0].id).toBe(before.body.item.id)

    // Running the same work again costs nothing: content hashes match.
    const chats = provider.requests.filter((r) => r.path === "/v1/chat/completions").length
    await admin.json("/api/v1/admin/ai/backfill", { method: "POST" })
    await Bun.sleep(1500)
    expect(provider.requests.filter((r) => r.path === "/v1/chat/completions").length).toBe(chats)

    const overview = (await admin.json("/api/v1/admin/ai")).body
    expect(overview.usage.find((row: any) => row.kind === "summary").requests).toBeGreaterThanOrEqual(2)
  })

  it("lets a person bring their own provider, and only admins set the default", async () => {
    const member = app.client()
    await member.signUp("member@aruvi.test")
    expect((await member.json("/api/v1/admin/ai")).status).toBe(403)
    expect((await member.json("/api/v1/me/ai")).body).toEqual({ own: null, usesDefault: false, defaultAvailable: false })

    const mine = await member.json("/api/v1/me/ai", { method: "PUT", body: { ...setup("test-key"), embedding: null } })
    expect(mine.status).toBe(200)
    expect(mine.body.own).toMatchObject({ chatModel: "fake-chat", embedding: null })

    // A form can leave the key out to keep the stored one.
    const { apiKey: _, ...withoutKey } = setup("test-key")
    const kept = await member.json("/api/v1/me/ai", { method: "PUT", body: { ...withoutKey, chatModel: "fake-chat-2", embedding: null } })
    expect(kept.status).toBe(200)
    expect(kept.body.own).toMatchObject({ chatModel: "fake-chat-2", hasApiKey: true })

    const cleared = await member.json("/api/v1/me/ai", { method: "DELETE" })
    expect(cleared.body.own).toBeNull()
  })
})
