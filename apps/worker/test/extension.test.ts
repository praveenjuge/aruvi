import { EXTENSION_CLIENTS } from "@aruvi/api/Authorization"
import { beforeAll, describe, expect, it } from "vitest"
import { password, setupPassword, visitor } from "./visitor.ts"

const origin = "https://aruvi.someone.workers.dev"
const extensionOrigin = "chrome-extension://gjflobknghkglnfkdllpkfeejomafodp"
const owner = visitor(origin)

beforeAll(async () => {
  expect((await owner.send("/api/auth/sign-up/email", { email: "owner@example.com", password, setupPassword })).status).toBe(200)
})

describe("browser extension", () => {
  it("signs in through the device flow as its own client in each browser", async () => {
    for (const { clientId, name } of Object.values(EXTENSION_CLIENTS)) {
      const response = await visitor(origin).fetch("/api/auth/device/code", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", origin: extensionOrigin },
        body: new URLSearchParams({ client_id: clientId, scope: "openid offline_access", resource: `${origin}/api/v1` })
      })
      expect(response.status).toBe(200)
      expect(response.headers.get("access-control-allow-origin")).toBe(extensionOrigin)
      const { user_code } = await response.json<{ user_code: string }>()
      expect(await owner.json(`/api/auth/device?user_code=${user_code}`)).toMatchObject({ client_id: clientId, status: "pending" })
      expect(await owner.json(`/api/auth/oauth2/public-client?client_id=${clientId}`)).toMatchObject({ client_name: name })
    }
  })

  it("lets extension origins call the API with a token, and no other site", async () => {
    const preflight = async (path: string, from: string) => {
      const response = await visitor(origin).fetch(path, {
        method: "OPTIONS",
        headers: { origin: from, "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type" }
      })
      return { status: response.status, allows: (what: string) => response.headers.get(`access-control-allow-${what}`) }
    }
    const allowed = await preflight("/api/v1/items/links", extensionOrigin)
    expect(allowed.status).toBe(204)
    expect(allowed.allows("origin")).toBe(extensionOrigin)
    expect(allowed.allows("headers")).toBe("authorization,content-type")
    expect(allowed.allows("credentials")).toBeNull()

    const firefox = "moz-extension://4b1d2c3e-1111-2222-3333-444455556666"
    expect((await preflight("/api/auth/oauth2/token", firefox)).allows("origin")).toBe(firefox)
    expect((await preflight("/api/v1/items/links", "https://example.com")).allows("origin")).toBeNull()
    // Signing in with a password stays for Aruvi's own pages.
    expect((await preflight("/api/auth/sign-in/email", extensionOrigin)).allows("origin")).toBeNull()
  })
})
