import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { type Client, makeTestApp, origin } from "./harness.ts"

const form = (fields: Record<string, string>) => ({
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(fields).toString()
})

/** Runs the device flow as the CLI client and returns its tokens. */
const deviceLogin = async (anonymous: Client, person: Client, resource: string) => {
  const code = await anonymous.fetch("/api/auth/device/code", form({
    client_id: "aruvi-cli",
    scope: "openid offline_access",
    resource
  }))
  expect(code.status, await code.clone().text()).toBe(200)
  const { device_code, user_code, verification_uri } = await code.json() as Record<string, string>
  expect(verification_uri).toBe(`${origin}/device`)

  const lookup = await person.json(`/api/auth/device?user_code=${user_code}`)
  expect(lookup.body).toMatchObject({ client_id: "aruvi-cli", status: "pending" })
  const approved = await person.json("/api/auth/device/approve", { method: "POST", body: { userCode: user_code } })
  expect(approved.status, JSON.stringify(approved.body)).toBe(200)

  const token = await anonymous.fetch("/api/auth/oauth2/token", form({
    grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: device_code!, client_id: "aruvi-cli"
  }))
  expect(token.status, await token.clone().text()).toBe(200)
  return await token.json() as { access_token: string; refresh_token?: string }
}

const mcp = (client: Client, token: string, body: unknown) =>
  client.fetch("/mcp", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-11-25"
    },
    body: JSON.stringify(body)
  })

const readRpc = async (response: Response) => {
  const text = await response.text()
  const data = text.startsWith("{") ? text : text.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5)).pop() ?? "{}"
  return JSON.parse(data) as { result?: any; error?: any }
}

describe("agents", () => {
  let app: ReturnType<typeof makeTestApp>
  let person: Client
  let anonymous: Client
  beforeEach(async () => {
    app = makeTestApp()
    person = app.client()
    anonymous = app.client()
    await person.signUp("me@aruvi.test")
    // Bearer requests shouldn't carry the person's cookie, so use a separate client.
  })
  afterEach(() => app.close())

  it("publishes discovery documents and challenges requests without a token", async () => {
    const resource = await anonymous.json("/.well-known/oauth-protected-resource/mcp")
    expect(resource.body).toMatchObject({ resource: `${origin}/mcp`, authorization_servers: [`${origin}/api/auth`] })
    const server = await anonymous.json("/.well-known/oauth-authorization-server/api/auth")
    expect(server.body.issuer).toBe(`${origin}/api/auth`)
    expect(server.body.device_authorization_endpoint).toContain("/device/code")

    const denied = await mcp(anonymous, "not-a-token", { jsonrpc: "2.0", id: 1, method: "tools/list" })
    expect(denied.status).toBe(401)
    expect(denied.headers.get("www-authenticate")).toContain(`resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`)
  })

  it("lets a device-flow agent use the REST API and MCP until it's disconnected", async () => {
    const { access_token, refresh_token } = await deviceLogin(anonymous, person, `${origin}/mcp`)
    expect(refresh_token).toBeDefined()
    const bearer = { authorization: `Bearer ${access_token}` }

    const saved = await anonymous.json("/api/v1/items/notes", {
      method: "POST",
      headers: bearer,
      body: { note: "From the CLI", reason: "Testing the API" }
    })
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)

    const init = await mcp(anonymous, access_token, {
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } }
    })
    expect(init.status).toBe(200)
    const sessionId = init.headers.get("mcp-session-id")
    const call = (id: number, method: string, params: unknown) =>
      anonymous.fetch("/mcp", {
        method: "POST",
        headers: {
          authorization: `Bearer ${access_token}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-11-25",
          ...(sessionId === null ? {} : { "mcp-session-id": sessionId })
        },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params })
      }).then(readRpc)

    const tools = await call(2, "tools/list", {})
    expect(tools.result.tools.map((t: { name: string }) => t.name)).toEqual(expect.arrayContaining([
      "search", "get_item", "save_link", "save_note", "update_item", "trash_item", "restore_item",
      "list_folders", "list_tags", "create_folder", "update_folder", "context_pack"
    ]))
    const folder = await call(3, "tools/call", { name: "create_folder", arguments: { name: "Agent finds", reason: "Grouping test notes" } })
    expect(folder.result.isError).not.toBe(true)
    const search = await call(4, "tools/call", { name: "search", arguments: { query: "CLI" } })
    expect(JSON.stringify(search.result)).toContain("From the CLI")

    const log = await person.json("/api/v1/activity")
    expect(log.body.entries[0]).toMatchObject({ actorKind: "agent", clientName: "Aruvi CLI", reason: "Grouping test notes" })

    const agents = await person.json("/api/v1/me/agents")
    expect(agents.body).toEqual([expect.objectContaining({ clientId: "aruvi-cli", name: "Aruvi CLI" })])
    expect((await person.json("/api/v1/me/agents/aruvi-cli", { method: "DELETE" })).status).toBe(204)
    expect((await anonymous.json("/api/v1/items", { headers: bearer })).status).toBe(401)
    expect((await person.json("/api/v1/me/agents")).body).toEqual([])
  })
})
