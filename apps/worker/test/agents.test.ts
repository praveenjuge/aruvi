import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { accounts, setUp, visitor } from "./visitor.ts"

const origin = "https://aruvi.someone.workers.dev"
const owner = visitor(origin, "203.0.113.1")
const agent = visitor(origin, "203.0.113.2")
const clientId = "https://agent.example/client.json"
const redirect_uri = "https://agent.example/callback"
const code_verifier = "v".repeat(64)

const inAccounts = <A>(ask: (sql: SqlStorage) => A) => runInDurableObject(accounts(), (_, state) => ask(state.storage.sql))
const form = (path: string, fields: Record<string, string>) => agent.fetch(path, { method: "POST", body: new URLSearchParams(fields) })

/** An agent as its metadata document would describe it, without fetching one. */
const introduce = () =>
  inAccounts((sql) => {
    const copy = (table: string, changes: (row: Record<string, SqlStorageValue>) => Record<string, SqlStorageValue>) => {
      for (const row of sql.exec(`SELECT * FROM ${table} WHERE clientId = 'aruvi-cli'`).toArray()) {
        const made = { ...row, id: crypto.randomUUID(), clientId, ...changes(row) }
        sql.exec(`INSERT INTO ${table} (${Object.keys(made).join(", ")}) VALUES (${Object.keys(made).map(() => "?").join(", ")})`, ...Object.values(made))
      }
    }
    copy("oauthClient", () => ({
      name: "Agent",
      skipConsent: 0,
      applicationType: "web",
      redirectUris: JSON.stringify([redirect_uri]),
      grantTypes: JSON.stringify(["authorization_code", "refresh_token"]),
      responseTypes: JSON.stringify(["code"])
    }))
    copy("oauthClientResource", () => ({}))
  })

const allow = async (resource: string) => {
  const digest = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code_verifier))).toString("base64url")
  const asked = new URLSearchParams({ client_id: clientId, response_type: "code", redirect_uri, scope: "openid offline_access", state: "s", code_challenge: digest, code_challenge_method: "S256", resource })
  const { searchParams } = new URL((await owner.fetch(`/api/auth/oauth2/authorize?${asked.toString()}`)).headers.get("location")!, origin)
  const code = searchParams.get("code")
  if (code !== null) return code
  const signed = new Set(["sig", "ba_param", ...searchParams.getAll("ba_param")])
  const consent = await owner.send("/api/auth/oauth2/consent", { accept: true, oauth_query: new URLSearchParams([...searchParams].filter(([name]) => signed.has(name))).toString() })
  return new URL((await consent.json<{ url: string }>()).url).searchParams.get("code")!
}
const redeem = (code: string, resource: string) => form("/api/auth/oauth2/token", { grant_type: "authorization_code", code, code_verifier, client_id: clientId, redirect_uri, resource })
const signInTo = async (resource: string) => {
  const { access_token } = await (await redeem(await allow(resource), resource)).json<{ access_token: string }>()
  return { authorization: `Bearer ${access_token}` }
}
const cliSignIn = async () => {
  const code = await (await form("/api/auth/device/code", { client_id: "aruvi-cli", scope: "openid offline_access", resource: `${origin}/api/v1` })).json<any>()
  await owner.fetch(`/api/auth/device?user_code=${code.user_code}`)
  await owner.send("/api/auth/device/approve", { userCode: code.user_code })
  const answer = await form("/api/auth/oauth2/token", { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: code.device_code, client_id: "aruvi-cli" })
  return { authorization: `Bearer ${(await answer.json<{ access_token: string }>()).access_token}` }
}
const trashed = async () => {
  const { item } = await (await owner.send("/api/v1/items/notes", { note: crypto.randomUUID() })).json<any>()
  await owner.send("/api/v1/items/trash", { ids: [item.id] })
  return item.id as string
}

beforeAll(async () => {
  await setUp(owner)
  await introduce()
}, 30_000)

describe("an agent", () => {
  it("uses a token only where it asked to: one for MCP doesn't open the API, nor the other way round", async () => {
    const statuses = async (headers: Record<string, string>) => [(await agent.fetch("/api/v1/items", { headers })).status, (await agent.send("/mcp", {}, headers)).status]
    const [api, mcp] = await statuses(await signInTo(`${origin}/mcp`))
    expect(api).toBe(401)
    expect(mcp).not.toBe(401)
    expect(await statuses(await signInTo(`${origin}/api/v1`))).toEqual([200, 401])
  })

  it("can't delete for good, which the person, their own token and the CLI can", async () => {
    const outcomes = async (who: typeof agent, headers: Record<string, string>) => {
      const ids = [await trashed()]
      return [(await who.send("/api/v1/items/delete-forever", { ids }, headers)).status, (await who.fetch("/api/v1/items/empty-trash", { method: "POST", headers })).status]
    }
    expect(await outcomes(agent, await signInTo(`${origin}/api/v1`))).toEqual([403, 403])
    const { secret } = await (await owner.send("/api/v1/account/tokens", { name: "Script", access: "write" })).json<{ secret: string }>()
    expect(await outcomes(agent, { authorization: `Bearer ${secret}` })).toEqual([200, 200])
    expect(await outcomes(agent, await cliSignIn())).toEqual([200, 200])
    expect(await outcomes(owner, {})).toEqual([200, 200])
  })

  it("is out when it's disconnected, also with a code it hadn't used yet", async () => {
    const resource = `${origin}/mcp`
    const code = await allow(resource)
    expect((await owner.fetch(`/api/v1/account/agents/${encodeURIComponent(clientId)}`, { method: "DELETE" })).status).toBe(204)
    expect((await redeem(code, resource)).status).toBe(400)
    expect((await redeem(await allow(resource), resource)).status).toBe(200)
  })
})

it("forgets codes nobody came back for, once a day", async () => {
  await form("/api/auth/device/code", { client_id: "aruvi-cli", scope: "openid" })
  await form("/api/auth/device/code", { client_id: "aruvi-cli", scope: "openid" })
  const codes = () => inAccounts((sql) => sql.exec<{ id: string }>("SELECT id FROM deviceCode ORDER BY id").toArray().map(({ id }) => id))
  const [old, ...fresh] = await codes()
  await inAccounts((sql) => void sql.exec("UPDATE deviceCode SET expiresAt = '2020-01-01T00:00:00.000Z' WHERE id = ?", old))
  const now = Date.now
  vi.spyOn(Date, "now").mockImplementation(() => now() + 24 * 60 * 60_000 + 60_000)
  await runDurableObjectAlarm(accounts())
  vi.restoreAllMocks()
  expect(await codes()).toEqual(fresh)
})
