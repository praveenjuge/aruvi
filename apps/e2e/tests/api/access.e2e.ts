import { createServer } from "node:http"
import { connectAgent, eventually, visitor } from "../../support/aruvi.ts"
import { api, describe, expect, test } from "../../support/test.ts"

describe("tokens, agent access and webhooks", () => {
  test("a personal token saves and reads; a read-only one can only read; a deleted one stops", api, async ({ app, person }) => {
    const origin = app.baseUrl!
    const made = await person.json("/api/v1/me/tokens", { method: "POST", body: { name: "Shortcut", access: "write" } })
    expect(made.status, JSON.stringify(made.body)).toBe(200)
    const writer = { authorization: `Bearer ${made.body.secret}` }
    const script = visitor(origin)
    const saved = await script.json("/api/v1/items/notes", { method: "POST", headers: writer, body: { note: "From a shortcut" } })
    expect(saved.status).toBe(200)
    const log = await person.json("/api/v1/activity")
    expect(log.body.entries[0]).toMatchObject({ actorKind: "agent", clientName: "Shortcut" })
    // Tokens can't manage tokens, webhooks or agents.
    expect((await script.json("/api/v1/me/tokens", { headers: writer })).status).toBe(403)
    expect((await script.json("/api/v1/me/webhooks", { method: "POST", headers: writer, body: { url: "https://example.com" } })).status).toBe(403)

    const reader = await person.json("/api/v1/me/tokens", { method: "POST", body: { name: "Reader", access: "read" } })
    const readOnly = { authorization: `Bearer ${reader.body.secret}` }
    expect((await script.json("/api/v1/items?q=shortcut", { headers: readOnly })).body.total).toBe(1)
    const refused = await script.json("/api/v1/items/notes", { method: "POST", headers: readOnly, body: { note: "Nope" } })
    expect(refused.status).toBe(403)
    expect(refused.body.message).toContain("can only read")

    const tokens = (await person.json("/api/v1/me/tokens")).body
    expect(tokens.map((token: { name: string }) => token.name)).toEqual(["Reader", "Shortcut"])
    expect(JSON.stringify(tokens)).not.toContain(made.body.secret)
    expect((await person.json(`/api/v1/me/tokens/${made.body.token.id}`, { method: "DELETE" })).status).toBe(204)
    expect((await script.json("/api/v1/items", { headers: writer })).status).toBe(401)
  })

  test("an agent limited to reading can search over MCP and REST but not change anything", api, async ({ app, person }) => {
    const origin = app.baseUrl!
    const { access_token } = await connectAgent(person)
    const agent = visitor(origin)
    const bearer = { authorization: `Bearer ${access_token}` }
    expect((await agent.json("/api/v1/items/notes", { method: "POST", headers: bearer, body: { note: "Before" } })).status).toBe(200)
    expect((await person.json("/api/v1/me/agents/aruvi-cli", { method: "PATCH", body: { access: "read" } })).status).toBe(204)
    expect((await person.json("/api/v1/me/agents")).body).toEqual([expect.objectContaining({ clientId: "aruvi-cli", access: "read" })])
    expect((await agent.json("/api/v1/items/notes", { method: "POST", headers: bearer, body: { note: "After" } })).status).toBe(403)
    expect((await agent.json("/api/v1/items", { headers: bearer })).body.total).toBe(1)
    // An agent can't give itself write access back.
    expect((await agent.json("/api/v1/me/agents/aruvi-cli", { method: "PATCH", headers: bearer, body: { access: "write" } })).status).toBe(403)
    expect((await person.json("/api/v1/me/agents/aruvi-cli", { method: "PATCH", body: { access: "write" } })).status).toBe(204)
    expect((await agent.json("/api/v1/items/notes", { method: "POST", headers: bearer, body: { note: "Again" } })).status).toBe(200)
  })

  test("a webhook gets each change, signed, and the test button reports how it went", api, async ({ admin }) => {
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
      // The receiver is on this machine, which Aruvi only reaches when the admin allows it.
      expect((await admin.json("/api/v1/admin/settings", { method: "PATCH", body: { allowPrivateNetworkFetch: true } })).status).toBe(200)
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
      await admin.json("/api/v1/admin/settings", { method: "PATCH", body: { allowPrivateNetworkFetch: false } })
    }
  })
})
