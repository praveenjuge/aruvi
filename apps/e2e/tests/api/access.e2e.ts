import { createServer } from "node:http"
import { adminEmail, connectAgent, eventually, signUp, visitor } from "../../support/aruvi.ts"
import { api, describe, expect, test } from "../../support/test.ts"

describe("tokens, agent access and webhooks", () => {
  test("an agent limited to reading can search over MCP and REST but not change anything", api, async ({ app, person }) => {
    const origin = app.baseUrl!
    const { access_token } = await connectAgent(person)
    const agent = visitor(origin)
    const bearer = { authorization: `Bearer ${access_token}` }
    expect((await agent.json("/api/v1/items/notes", { method: "POST", headers: bearer, body: { note: "Before" } })).status).toBe(200)
    expect((await person.json("/api/v1/account/agents/aruvi-cli", { method: "PATCH", body: { access: "read" } })).status).toBe(204)
    expect((await person.json("/api/v1/account/agents")).body).toEqual([expect.objectContaining({ clientId: "aruvi-cli", access: "read" })])
    expect((await agent.json("/api/v1/items/notes", { method: "POST", headers: bearer, body: { note: "After" } })).status).toBe(403)
    expect((await agent.json("/api/v1/items", { headers: bearer })).body.total).toBe(1)
    // An agent can't give itself write access back.
    expect((await agent.json("/api/v1/account/agents/aruvi-cli", { method: "PATCH", headers: bearer, body: { access: "write" } })).status).toBe(403)
    expect((await person.json("/api/v1/account/agents/aruvi-cli", { method: "PATCH", body: { access: "write" } })).status).toBe(204)
    expect((await agent.json("/api/v1/items/notes", { method: "POST", headers: bearer, body: { note: "Again" } })).status).toBe(200)
  })

  test("a webhook gets each change, signed, and the test button reports how it went", api, async ({ fresh }) => {
    const admin = await signUp(fresh.origin, adminEmail)
    const received: Array<{ body: any; signature: string | undefined }> = []
    const server = createServer((request, response) => {
      let body = ""
      request.on("data", (chunk) => (body += chunk))
      request.on("end", () => {
        received.push({ body: JSON.parse(body), signature: request.headers["x-aruvi-signature"] as string | undefined })
        response.writeHead(200).end()
      })
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const { port } = server.address() as { port: number }
    try {
      const made = await admin.json("/api/v1/me/webhooks", { method: "POST", body: { url: `http://127.0.0.1:${port}/hook` } })
      expect(made.status, JSON.stringify(made.body)).toBe(200)
      expect(made.body.secret).toMatch(/^whsec_/)
      const tested = await admin.json(`/api/v1/me/webhooks/${made.body.webhook.id}/test`, { method: "POST" })
      expect(tested.body).toMatchObject({ lastStatus: 200, lastError: null })
      const saved = await admin.json("/api/v1/items/notes", { method: "POST", body: { title: "Hooked", note: "Ring" } })
      const delivery = await eventually(async () => received.find((r) => r.body.event === "change"))
      expect(delivery.body).toMatchObject({ action: "save", items: [{ id: saved.body.item.id, title: "Hooked", type: "note" }] })
      expect(delivery.signature).toMatch(/^sha256=[0-9a-f]{64}$/)
      expect((await admin.json(`/api/v1/me/webhooks/${made.body.webhook.id}`, { method: "DELETE" })).status).toBe(204)
    } finally {
      server.close()
    }
  })
})
