import { connectAgent, requestDeviceCode, visitor } from "../../support/aruvi.ts"
import { api, describe, expect, test } from "../../support/test.ts"

const protocolVersion = "2025-11-25"

/** An MCP client over Streamable HTTP, with one bearer token. */
const mcpClient = (origin: string, token: string) => {
  let sessionId: string | null = null
  let id = 0
  const post = (body: unknown) =>
    fetch(`${origin}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": protocolVersion,
        ...(sessionId === null ? {} : { "mcp-session-id": sessionId })
      },
      body: JSON.stringify(body)
    })
  const rpc = async (method: string, params: unknown) => {
    const response = await post({ jsonrpc: "2.0", id: ++id, method, params })
    sessionId ??= response.headers.get("mcp-session-id")
    const text = await response.text()
    const data = text.startsWith("{") ? text : text.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5)).pop() ?? "{}"
    return { status: response.status, ...JSON.parse(data) as { result?: any; error?: any } }
  }
  return {
    post,
    rpc,
    initialize: () => rpc("initialize", { protocolVersion, capabilities: {}, clientInfo: { name: "e2e", version: "1" } }),
    listTools: () => rpc("tools/list", {}),
    /** Calls a tool and fails the test if it reports an error. */
    call: async (name: string, args: Record<string, unknown>) => {
      const { result } = await rpc("tools/call", { name, arguments: args })
      expect(result?.isError, JSON.stringify(result)).not.toBe(true)
      return result
    }
  }
}

describe("agents", () => {
  test("discovery documents are published, and requests without a token are challenged", api, async ({ app }) => {
    const origin = app.baseUrl!
    const anonymous = visitor(origin)
    expect((await anonymous.json("/.well-known/oauth-protected-resource/mcp")).body)
      .toMatchObject({ resource: `${origin}/mcp`, authorization_servers: [`${origin}/api/auth`] })
    const server = (await anonymous.json("/.well-known/oauth-authorization-server/api/auth")).body
    expect(server.issuer).toBe(`${origin}/api/auth`)
    expect(server.device_authorization_endpoint).toContain("/device/code")
    expect(server.client_id_metadata_document_supported).toBe(true)

    const denied = await mcpClient(origin, "not-a-token").post({ jsonrpc: "2.0", id: 1, method: "tools/list" })
    expect(denied.status).toBe(401)
    expect(denied.headers.get("www-authenticate")).toContain(`resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`)

    // Signing in agents with their own registration is off; they identify with a metadata URL instead.
    const registration = await anonymous.json("/api/auth/oauth2/register", {
      method: "POST",
      body: { client_name: "Unknown", redirect_uris: ["http://127.0.0.1:9/callback"], token_endpoint_auth_method: "none" }
    })
    expect(registration.status).not.toBe(200)
  })

  test("a device code shows what's asking, and can't be used before it's approved", api, async ({ app, person }) => {
    const code = await requestDeviceCode(app.baseUrl!)
    expect(code.verification_uri).toBe(`${app.baseUrl}/device`)
    expect(code.verification_uri_complete).toContain(code.user_code)
    expect((await person.json(`/api/auth/device?user_code=${code.user_code}`)).body).toMatchObject({ client_id: "aruvi-cli", status: "pending" })

    const early = await fetch(`${app.baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: code.device_code, client_id: "aruvi-cli" })
    })
    expect(early.status).toBe(400)
    expect((await early.json()).error).toBe("authorization_pending")
  })

  test("a device-flow agent uses the REST API and MCP, shows in the log, until it's disconnected", api, async ({ app, person }) => {
    const origin = app.baseUrl!
    const { access_token, refresh_token } = await connectAgent(person, `${origin}/mcp`)
    expect(refresh_token).toBeDefined()
    const agent = visitor(origin)
    const bearer = { authorization: `Bearer ${access_token}` }

    const saved = await agent.json("/api/v1/items/notes", { method: "POST", headers: bearer, body: { note: "From the CLI", reason: "Testing the API" } })
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)

    const mcp = mcpClient(origin, access_token)
    expect((await mcp.initialize()).status).toBe(200)
    const { result: { tools } } = await mcp.listTools()
    expect(tools.map((tool: { name: string }) => tool.name)).toEqual(expect.arrayContaining([
      "search", "get_item", "related_items", "find_link", "shuffle", "save_link", "save_note", "update_item", "update_items", "trash_items", "restore_items", "refetch_items",
      "list_folders", "list_tags", "create_folder", "update_folder", "delete_folder", "rename_tag", "delete_tag",
      "tag_cleanup", "merge_tags", "delete_tags",
      "list_highlights", "add_highlight", "update_highlight", "delete_highlight",
      "list_rules", "create_rule", "update_rule", "delete_rule", "run_rule",
      "list_feeds", "follow_feed", "update_feed", "unfollow_feed", "check_feed",
      "undo", "redo", "context_pack"
    ]))

    const marked = await mcp.call("add_highlight", { itemId: saved.body.item.id, quote: "From the CLI", note: "Where it came from" })
    expect(marked.structuredContent.highlight.note).toBe("Where it came from")
    const highlights = await mcp.call("list_highlights", {})
    expect(highlights.structuredContent).toMatchObject({ highlights: [{ quote: "From the CLI" }], contentNotice: expect.any(String) })
    await mcp.call("delete_highlight", { id: marked.structuredContent.highlight.id })

    const rule = await mcp.call("create_rule", { name: "Pin notes", query: "type:note", actions: { pin: true } })
    expect((await mcp.call("run_rule", { id: rule.structuredContent.id })).structuredContent).toEqual({ items: 1 })
    expect((await mcp.call("list_rules", {})).structuredContent.rules).toHaveLength(1)
    await mcp.call("delete_rule", { id: rule.structuredContent.id })
    expect((await mcp.call("list_feeds", {})).structuredContent).toMatchObject({ feeds: [], contentNotice: expect.any(String) })
    // Shared links publish part of the library, so agents can't make them.
    expect(tools.map((tool: { name: string }) => tool.name).some((name: string) => name.includes("share"))).toBe(false)

    const folder = await mcp.call("create_folder", { name: "Agent finds", reason: "Grouping test notes" })
    expect(JSON.stringify((await mcp.call("search", { q: "CLI" })))).toContain("From the CLI")

    // Many items move and get tagged in one change, which one undo puts back.
    const second = await agent.json("/api/v1/items/notes", { method: "POST", headers: bearer, body: { note: "Second note" } })
    const ids = [saved.body.item.id, second.body.item.id]
    const moved = await mcp.call("update_items", { ids, folderId: "Agent finds", addTags: ["from-agent"], reason: "Filing test notes" })
    const filed = await agent.json("/api/v1/items?q=tag:from-agent", { headers: bearer })
    expect(filed.body.items.map((item: { folderId: string }) => item.folderId)).toEqual(ids.map(() => folder.structuredContent.folder.id))
    const related = await mcp.call("related_items", { id: saved.body.item.id })
    expect(related.structuredContent.items.map((item: { id: string }) => item.id)).toEqual([second.body.item.id])

    const renamed = await mcp.call("rename_tag", { from: "from-agent", to: "agent-notes" })
    await mcp.call("undo", { id: renamed.structuredContent.activityId })
    expect((await agent.json("/api/v1/items?q=tag:from-agent", { headers: bearer })).body.total).toBe(2)
    await mcp.call("undo", { id: moved.structuredContent.activityId })
    expect((await agent.json("/api/v1/items?q=tag:from-agent", { headers: bearer })).body.total).toBe(0)
    await mcp.call("redo", { id: moved.structuredContent.activityId })
    expect((await agent.json("/api/v1/items?q=tag:from-agent", { headers: bearer })).body.total).toBe(2)
    await mcp.call("undo", { id: moved.structuredContent.activityId })
    await mcp.call("delete_folder", { id: folder.structuredContent.folder.id, reason: "No longer needed" })
    expect((await person.json("/api/v1/folders")).body).toEqual([])

    expect(JSON.stringify(await mcp.call("get_item", { id: saved.body.item.id }))).toContain("From the CLI")
    const missing = await mcp.rpc("tools/call", { name: "get_item", arguments: { id: "nope" } })
    expect(missing.result).toMatchObject({ isError: true })
    expect(JSON.stringify(missing.result)).toContain("That item doesn't exist.")

    // Agents can't see or end the person's browser sessions.
    expect((await agent.json("/api/v1/me/sessions", { headers: bearer })).status).toBe(403)

    const log = await person.json("/api/v1/activity")
    expect(log.body.entries[0]).toMatchObject({ actorKind: "agent", clientName: "Aruvi CLI", reason: "No longer needed" })
    expect(log.body.entries.filter((entry: { action: string }) => entry.action === "connect-agent")).toMatchObject([
      { actorKind: "agent", clientName: "Aruvi CLI", summary: "Connected Aruvi CLI" }
    ])

    expect((await person.json("/api/v1/me/agents")).body).toEqual([expect.objectContaining({ clientId: "aruvi-cli", name: "Aruvi CLI" })])
    expect((await person.json("/api/v1/me/agents/aruvi-cli", { method: "DELETE" })).status).toBe(204)
    expect((await agent.json("/api/v1/items", { headers: bearer })).status).toBe(401)
    expect((await person.json("/api/v1/me/agents")).body).toEqual([])
  })
})
