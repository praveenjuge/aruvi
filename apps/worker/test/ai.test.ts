import { runInDurableObject } from "cloudflare:test"
import { env } from "cloudflare:workers"
import { beforeAll, beforeEach, expect, it, vi } from "vitest"
import { pdf, toMarkdown } from "../../../packages/core/test/pdf.ts"
import { password, setupPassword, visitor } from "./visitor.ts"

const owner = visitor("https://aruvi.someone.workers.dev")

/** Stands in for Cloudflare's AI, which tests can't reach. Each topic is one direction, so words that mean the same are close. */
const topics: Record<string, number> = { cat: 0, kitten: 0, garden: 1, tomatoes: 1 }
const run = vi.fn<(model: string, input: any) => Promise<Response>>()
const answer = async (_model: string, input: any) => {
  if (input.messages === undefined) {
    const vectors = (input.input as Array<string>).map((text) => {
      const vector = Array.from({ length: input.dimensions }, () => 0.01)
      for (const word of text.toLowerCase().match(/[a-z]+/g) ?? []) if (topics[word] !== undefined) vector[topics[word]]! += 1
      return vector
    })
    return Response.json({ object: "list", model: "e", data: vectors.map((embedding, index) => ({ object: "embedding", index, embedding })), usage: { prompt_tokens: 1, total_tokens: 1 } })
  }
  const content = JSON.stringify({ summary: "What a cat eats.", tags: ["pets"] })
  return Response.json({
    id: "1", object: "chat.completion", created: 1, model: "c",
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
    usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }
  })
}

const saveNote = async (note: string) => (await (await owner.send("/api/v1/items/notes", { note })).json() as any).item.id as string
const item = (id: string) => owner.json(`/api/v1/items/${id}`)
const setAi = (body: unknown) => owner.fetch("/api/v1/admin/ai/jobs", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })

beforeAll(async () => {
  // Before its first request, so the library opens with it.
  await runInDurableObject(env.ARUVI.getByName("library"), (library) => {
    const { env } = library as unknown as { env: Record<string, unknown> }
    Object.defineProperty(library, "env", { value: { ...env, AI: { run, toMarkdown } } })
  })
  expect((await owner.send("/api/auth/sign-up/email", { email: "owner@example.com", password, setupPassword })).status).toBe(200)
})
beforeEach(() => {
  run.mockReset()
  run.mockImplementation(answer)
})

it("summarizes, tags and finds by meaning from the start, with nothing to set up", async () => {
  const cat = await saveNote("The cat gets wet food in the morning and dry food at night.")
  await saveNote("The garden needs water before the tomatoes flower this year.")
  await vi.waitFor(async () => expect(await item(cat)).toMatchObject({ summary: "What a cat eats.", tags: [{ name: "pets", addedBy: "ai" }] }), { timeout: 4000 })
  await vi.waitFor(async () => expect((await owner.json("/api/v1/items?q=kitten")).items[0]?.id).toBe(cat), { timeout: 4000 })
  expect(run).toHaveBeenCalledWith("@cf/google/gemma-4-26b-a4b-it", expect.objectContaining({ chat_template_kwargs: { enable_thinking: false } }), expect.anything())
})

it("does nothing once the admin switches it off", async () => {
  expect(await (await setAi({ enabled: false })).json()).toMatchObject({ enabled: false })
  // Reading a PDF takes no model, so its text is still found.
  const form = new FormData()
  form.set("file", new File([pdf], "river-trip.pdf"))
  await owner.fetch("/api/v1/items/files", { method: "POST", body: form })
  await vi.waitFor(async () => expect((await owner.json("/api/v1/items?q=coracles")).total).toBe(1), { timeout: 4000 })
  await saveNote("Nobody but me reads this note about the garden and its birds.")
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(run).not.toHaveBeenCalled()
  expect(await (await setAi({ enabled: true })).json()).toMatchObject({ enabled: true })
  // It catches up on what was saved meanwhile.
  await vi.waitFor(() => expect(run).toHaveBeenCalled(), { timeout: 4000 })
})

it("waits for the next day when the free allowance is used up, while everything else goes on", async () => {
  run.mockRejectedValue(new Error("3036: You have used up your daily free allocation of 10,000 neurons."))
  await saveNote("One more note, long enough to be worth a summary of its own.")
  const midnight = (Math.floor(Date.now() / 86_400_000) + 1) * 86_400_000
  await vi.waitFor(async () => expect((await owner.json("/api/v1/admin/ai")).pausedUntil).toBe(midnight), { timeout: 4000 })
  run.mockClear()

  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    new Response("<title>Monsoon</title><article><p>The first rain came in June, a week late, and stayed for a month.</p></article>", { headers: { "content-type": "text/html" } }))
  const link = (await (await owner.send("/api/v1/items/links", { url: "https://example.com/monsoon" })).json() as any).item.id
  await vi.waitFor(async () => expect((await item(link)).fetchStatus).toBe("ok"), { timeout: 4000 })
  expect((await owner.json("/api/v1/items?q=monsoon")).total).toBe(1)
  expect(run).not.toHaveBeenCalled()
})
