import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { expect, test } from "@playwright/test"
import { password } from "./helpers.ts"

/** Each topic is one dimension; words that mean the same count toward the same one. */
const topics: Record<string, number> = { cat: 0, kitten: 0, feline: 0, food: 1, feeding: 1 }
const embed = (text: string) => {
  const vector = [0, 0, 0, 0, 0.1]
  for (const word of text.toLowerCase().match(/[a-z]+/g) ?? []) {
    const topic = topics[word]
    if (topic !== undefined) vector[topic]! += 1
  }
  return vector
}

/** A small OpenAI-compatible provider, so the test needs no network or keys. */
const startProvider = () =>
  new Promise<{ server: Server; url: string }>((resolve) => {
    const server = createServer((request, response) => {
      let raw = ""
      request.on("data", (chunk) => (raw += chunk))
      request.on("end", () => {
        const body = JSON.parse(raw || "{}")
        const send = (value: unknown) => {
          response.writeHead(200, { "content-type": "application/json" })
          response.end(JSON.stringify(value))
        }
        if (request.url === "/v1/embeddings") {
          const inputs: Array<string> = Array.isArray(body.input) ? body.input : [body.input]
          return send({ object: "list", model: body.model, data: inputs.map((input, index) => ({ object: "embedding", index, embedding: embed(input) })), usage: { prompt_tokens: 5, total_tokens: 5 } })
        }
        const content = body.response_format?.type === "json_schema"
          ? JSON.stringify({ summary: "How and when to feed a cat each day.", tags: ["pet-care", "cats"] })
          : "ok"
        send({
          id: "chatcmpl-e2e",
          object: "chat.completion",
          created: Math.floor(Date.now() / 1000),
          model: body.model,
          choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
          usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }
        })
      })
    })
    server.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` }))
  })

let provider: { server: Server; url: string }
test.beforeAll(async () => {
  provider = await startProvider()
})
test.afterAll(() => provider.server.close())

test("an admin sets up AI, and new items get summaries, tags and search by meaning", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-forwarded-for": "198.18.9.1" })
  await page.goto("/login")
  await page.getByLabel("Email").fill("admin@aruvi.test")
  await page.getByLabel("Password").fill(password)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Everything" })).toBeVisible()

  await page.goto("/admin")
  const ai = page.getByRole("region", { name: "AI", exact: true })
  await ai.getByRole("button", { name: "Set up AI" }).click()
  await ai.getByLabel("Provider").selectOption("openai-compatible")
  await ai.getByLabel("Server address").first().fill(provider.url)
  await ai.getByLabel("Model", { exact: true }).fill("fake-chat")
  await ai.getByLabel("API key", { exact: true }).fill("e2e-key")
  await ai.getByLabel("Server address").nth(1).fill(provider.url)
  await ai.getByLabel("Embedding model").fill("fake-embed")
  await ai.getByRole("button", { name: "Check and save" }).click()
  await expect(ai.getByText("fake-chat")).toBeVisible()
  await expect(ai.getByRole("heading", { name: "What AI does" })).toBeVisible()
  await page.screenshot({ path: "test-results/ai-admin.png", fullPage: true })

  const saved = await page.request.post("/api/v1/items/notes", {
    headers: { origin: new URL(page.url()).origin },
    data: { note: "Feeding schedule for the cat: wet food in the morning, dry food at night." }
  })
  expect(saved.status()).toBe(200)
  const { item } = await saved.json()

  await page.goto(`/items/${item.id}`)
  await expect(page.getByText("How and when to feed a cat each day.")).toBeVisible({ timeout: 15_000 })
  await expect(page.locator("#main").getByText("pet-care")).toBeVisible()

  await page.goto("/")
  await page.getByLabel("Search your library").fill("kitten")
  await expect(page.getByRole("link", { name: /Feeding schedule for the cat/ }).first()).toBeVisible({ timeout: 15_000 })
  await page.screenshot({ path: "test-results/ai-search.png", fullPage: true })

  // Leave the shared test server without AI for the specs that follow.
  await page.goto("/admin")
  await ai.getByRole("button", { name: "Remove" }).click()
  await expect(ai.getByRole("button", { name: "Set up AI" })).toBeVisible()
})
