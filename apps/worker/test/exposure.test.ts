import { beforeAll, describe, expect, it } from "vitest"
import { accountsWith, password, setUp, visitor } from "./visitor.ts"

const origin = "https://aruvi.someone.workers.dev"
const email = "owner@example.com"
const owner = visitor(origin, "203.0.113.1")
const stranger = visitor(origin, "203.0.113.2")

const form = (path: string, fields: Record<string, string>) => stranger.fetch(path, { method: "POST", body: new URLSearchParams(fields) })

const connectAgent = async () => {
  const code = await (await form("/api/auth/device/code", { client_id: "aruvi-cli", scope: "openid offline_access", resource: `${origin}/api/v1` })).json<any>()
  await owner.fetch(`/api/auth/device?user_code=${code.user_code}`)
  expect((await owner.send("/api/auth/device/approve", { userCode: code.user_code })).status).toBe(200)
  const answer = await form("/api/auth/oauth2/token", { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: code.device_code, client_id: "aruvi-cli" })
  return (await answer.json<{ access_token: string }>()).access_token
}

beforeAll(async () => {
  await setUp(owner, email)
}, 30_000)

describe("Better Auth", () => {
  it("answers only what Aruvi uses, signed in or not", async () => {
    const unused = [
      "GET /list-sessions", "GET /get-session", "GET /list-accounts", "GET /token", "GET /verify-email", "GET /oauth2/get-clients", "GET /delete-user/callback",
      "POST /verify-password", "POST /update-user", "POST /update-session", "POST /change-email", "POST /unlink-account", "POST /link-social", "POST /revoke-sessions",
      "POST /sign-up/email", "POST /send-verification-email", "POST /sign-in/social", "POST /oauth2/create-client", "POST /oauth2/update-client", "POST /admin/oauth2/create-client"
    ]
    for (const endpoint of unused) {
      const [method, path] = endpoint.split(" ") as [string, string]
      for (const who of [owner, stranger]) {
        const response = method === "GET" ? await who.fetch(`/api/auth${path}`) : await who.send(`/api/auth${path}`, { password })
        expect(response.status, endpoint).toBe(404)
      }
    }
  })

  it("still answers at every address its discovery document gives", async () => {
    const discovery = await stranger.json("/.well-known/oauth-authorization-server/api/auth")
    const addresses = Object.entries(discovery).filter(([name]) => /_endpoint$|^jwks_uri$/.test(name)).map(([, address]) => new URL(address as string).pathname)
    expect(addresses.length).toBeGreaterThan(4)
    for (const path of addresses) {
      const statuses = [(await stranger.fetch(path)).status, (await form(path, {})).status]
      expect(statuses.every((status) => status === 404), path).toBe(false)
    }
  })

  it("lets no agent register itself; they identify with a metadata document", async () => {
    const client = { client_name: "Unknown", redirect_uris: ["http://127.0.0.1:9/callback"], token_endpoint_auth_method: "none" }
    expect((await stranger.send("/api/auth/oauth2/register", client)).status).toBe(403)
  })

  it("deletes no account without its password, however recent the sign-in", async () => {
    expect((await owner.send("/api/auth/delete-user", {})).status).toBe(400)
    expect((await owner.json("/api/v1/session")).user).toMatchObject({ email })
  })
})

it("a flood of made-up tokens doesn't lock out agents that are signed in", async () => {
  const token = await connectAgent()
  const asAgent = () => stranger.fetch("/api/v1/items", { headers: { authorization: `Bearer ${token}` } })
  expect((await asAgent()).status).toBe(200)
  for (let n = 0; n < 150; n++) {
    expect((await stranger.fetch("/api/v1/items", { headers: { authorization: `Bearer made.up.${n}` } })).status).toBe(401)
  }
  expect((await asAgent()).status).toBe(200)
}, 30_000)

it("a wrong password is answered without waiting for that person's library, which would tell who has an account", async () => {
  const silent = { getByName: () => ({ note: () => new Promise(() => {}) }) }
  await accountsWith({ ADMIN_EMAIL: email, LIBRARIES: silent as never })
  expect((await stranger.send("/api/auth/sign-in/email", { email, password: "not-the-password" })).status).toBe(401)
}, 10_000)
