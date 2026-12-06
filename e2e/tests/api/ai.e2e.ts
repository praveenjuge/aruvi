import { aiKey, catSummary } from "../../support/ai.ts"
import { adminEmail, eventually, signUp } from "../../support/aruvi.ts"
import { api, describe, expect, test } from "../../support/test.ts"

const setup = (url: string, apiKey: string) => ({
  provider: "openai-compatible",
  baseUrl: url,
  chatModel: "fake-chat",
  apiKey,
  embedding: { provider: "openai-compatible", baseUrl: url, model: "fake-embed", apiKey }
})

describe("AI", () => {
  test("the admin's AI summarizes, tags and embeds items, old and new, and finds them by meaning", api, async ({ services, fresh }) => {
    const admin = await signUp(fresh.origin, adminEmail, "Admin")
    const refused = await admin.json("/api/v1/admin/ai", { method: "PUT", body: setup(services.ai.url, "wrong-key") })
    expect(refused.status).toBe(400)
    expect(refused.body.message).toContain("API key")
    expect((await admin.json("/api/v1/admin/ai")).body.setup).toBeNull()

    const before = await admin.json("/api/v1/items/notes", {
      method: "POST",
      body: { note: "Saved before AI was set up. Mostly about gardening and growing tomatoes in pots." }
    })
    const saved = await admin.json("/api/v1/admin/ai", { method: "PUT", body: setup(services.ai.url, aiKey) })
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    expect(saved.body.setup).toMatchObject({
      provider: "openai-compatible",
      chatModel: "fake-chat",
      hasApiKey: true,
      embedding: { model: "fake-embed", dimensions: 8, hasApiKey: true }
    })
    expect(JSON.stringify(saved.body)).not.toContain(aiKey)

    const { body: { item: { id } } } = await admin.json("/api/v1/items/notes", {
      method: "POST",
      body: { note: "Feeding schedule for the cat: wet food in the morning, dry food at night, fresh water always." }
    })
    const item = async (id: string) => (await admin.json(`/api/v1/items/${id}`)).body
    const enriched = await eventually(async () => {
      const got = await item(id)
      return got.summary !== null && got.tags.length > 0 ? got : undefined
    })
    expect(enriched.summary).toBe(catSummary)
    // At most three tags, lowercase with hyphens, marked as added by AI.
    expect(enriched.tags.map((tag: { name: string; addedBy: string }) => [tag.name, tag.addedBy])).toEqual([
      ["cats", "ai"],
      ["home", "ai"],
      ["pet-care", "ai"]
    ])

    // The item saved earlier is caught up too.
    await eventually(async () => (await item(before.body.item.id)).summary ?? undefined)

    // "kitten" isn't in the note, but it means the same thing as "cat".
    const search = async (q: string) => (await admin.json(`/api/v1/items?q=${q}`)).body
    const found = await eventually(async () => {
      const page = await search("kitten")
      return page.total > 0 ? page : undefined
    })
    expect(found.items[0].id).toBe(id)
    expect(await services.ai.sentDimensions()).toBe(false)
    expect((await search("tomatoes")).items[0].id).toBe(before.body.item.id)

    // Related items come by meaning: another note on cats, not the one on gardening.
    const { body: { item: kitten } } = await admin.json("/api/v1/items/notes", { method: "POST", body: { note: "A kitten eats little and often." } })
    const related = await eventually(async () => {
      const list = (await admin.json(`/api/v1/items/${id}/related`)).body
      return list.length > 0 ? list : undefined
    })
    expect(related.map((other: { id: string }) => other.id)).toEqual([kitten.id])

    const overview = (await admin.json("/api/v1/admin/ai")).body
    expect(overview.usage.find((row: { kind: string }) => row.kind === "summary")?.requests).toBeGreaterThanOrEqual(2)

    // Every member uses it, without seeing how it's set up.
    const member = await signUp(fresh.origin)
    expect((await member.json("/api/v1/admin/ai")).status).toBe(403)
    expect((await member.json("/api/v1/me/ai")).body).toMatchObject({ own: null, usesDefault: true, defaultAvailable: true })
  })

  test("a member brings their own AI, and keeps its key when changing it", api, async ({ services, person: member }) => {
    expect((await member.json("/api/v1/admin/ai")).status).toBe(403)
    expect((await member.json("/api/v1/me/ai")).body).toEqual({ own: null, usesDefault: false, defaultAvailable: false })

    const mine = await member.json("/api/v1/me/ai", { method: "PUT", body: { ...setup(services.ai.url, aiKey), embedding: null } })
    expect(mine.body.own).toMatchObject({ chatModel: "fake-chat", embedding: null })

    // A form can leave the key out to keep the stored one.
    const { apiKey: _, ...withoutKey } = setup(services.ai.url, aiKey)
    const kept = await member.json("/api/v1/me/ai", { method: "PUT", body: { ...withoutKey, chatModel: "fake-chat-2", embedding: null } })
    expect(kept.body.own).toMatchObject({ chatModel: "fake-chat-2", hasApiKey: true })

    expect((await member.json("/api/v1/me/ai", { method: "DELETE" })).body.own).toBeNull()
  })
})
