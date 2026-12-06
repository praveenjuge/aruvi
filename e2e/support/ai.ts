/**
 * A small OpenAI-compatible provider, so AI tests need no network or keys.
 * It answers only the key `test-key`, summarizes anything about cats the same
 * way, and embeds text on a few topics so search by meaning can be checked.
 */
import { defineService } from "e2e"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"

export const aiKey = "test-key"
export const catSummary = "How and when to feed a cat each day."

/** Each topic is one dimension; words that mean the same count toward the same one. */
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

/** The item a summary request is about: its title and text, not the library's existing tags. */
const itemOf = (messages: unknown) => {
  const prompt = JSON.stringify(messages)
  return prompt.slice(Math.max(prompt.indexOf("Title:"), 0))
}

export const aiProvider = defineService({
  async *start({ signal }) {
    const requests: Array<{ path: string; body: any }> = []
    const server = createServer((request, response) => {
      let raw = ""
      request.on("data", (chunk) => (raw += chunk))
      request.on("end", () => {
        const body = JSON.parse(raw || "{}")
        const path = request.url ?? "/"
        requests.push({ path, body })
        const send = (status: number, value: unknown) => {
          response.writeHead(status, { "content-type": "application/json" })
          response.end(JSON.stringify(value))
        }
        if (request.headers.authorization !== `Bearer ${aiKey}`) {
          return send(401, { error: { message: "Incorrect API key provided" } })
        }
        if (path === "/v1/embeddings") {
          const inputs: Array<string> = Array.isArray(body.input) ? body.input : [body.input]
          return send(200, {
            object: "list",
            model: body.model,
            data: inputs.map((input, index) => ({ object: "embedding", index, embedding: embed(input) })),
            usage: { prompt_tokens: 10, total_tokens: 10 }
          })
        }
        if (path === "/v1/chat/completions") {
          const content = body.response_format?.type === "json_schema"
            ? JSON.stringify(/cat/i.test(itemOf(body.messages))
              ? { summary: catSummary, tags: ["Pet Care", "cats", "home", "extra"] }
              : { summary: "Something saved for later.", tags: ["misc"] })
            : "ok"
          return send(200, {
            id: "chatcmpl-e2e",
            object: "chat.completion",
            created: Math.floor(Date.now() / 1000),
            model: body.model,
            choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
            usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 }
          })
        }
        send(404, { error: { message: "Not found" } })
      })
    })
    await new Promise<void>((resolve) => server.listen({ port: 0, host: "127.0.0.1", signal }, resolve))
    const { port } = server.address() as AddressInfo
    yield {
      url: `http://127.0.0.1:${port}/v1`,
      /** Whether any embeddings request asked for `dimensions`, which many servers reject. */
      sentDimensions: () => requests.some((r) => r.path === "/v1/embeddings" && "dimensions" in r.body)
    }
    await new Promise((resolve) => server.close(resolve))
  }
})
