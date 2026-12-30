import { adminEmail, openRegistration, signUp, uniqueEmail, visitor } from "../../support/aruvi.ts"
import { api, describe, expect, test } from "../../support/test.ts"

describe("accounts", () => {
  test("only the admin's email gets the first account, and nobody else registers until the admin turns it on", api, async ({ fresh }) => {
    const stranger = visitor(fresh.origin)
    expect((await stranger.json("/api/v1/session")).body).toEqual({ user: null, registration: "admin", email: "ready", addresses: null, linkFor: null })
    const register = async () => (await stranger.json("/api/auth/register", { method: "POST", body: { email: uniqueEmail("stranger") } })).status
    expect(await register()).toBe(200)
    const admin = await signUp(fresh.origin, adminEmail)
    expect((await admin.json("/api/v1/session")).body.user).toMatchObject({ email: adminEmail, role: "admin" })

    expect((await stranger.json("/api/v1/session")).body.registration).toBe("closed")
    expect(await register()).toBe(403)
    await openRegistration(admin)
    const member = await signUp(fresh.origin)
    expect((await member.json("/api/v1/session")).body.user.role).toBe("member")
    expect((await member.json("/api/v1/admin/settings")).status).toBe(403)
    expect((await member.json("/api/v1/admin/users")).status).toBe(403)
  })

  test("the API refuses calls without a session, and writes from other sites", api, async ({ app, admin }) => {
    const anonymous = visitor(app.baseUrl!)
    expect((await anonymous.json("/api/v1/items")).status).toBe(401)
    expect((await anonymous.json("/api/v1/admin/users")).status).toBe(401)
    const crossSite = await admin.json("/api/v1/admin/ai/jobs", {
      method: "PATCH",
      headers: { origin: "https://evil.example" },
      body: { enabled: false }
    })
    expect(crossSite.status).toBe(403)
  })

  test("the API reference is a page Cloudflare serves, and its document an answer", api, async ({ app }) => {
    const page = await fetch(`${app.baseUrl}/api/v1/docs`)
    expect(page.status).toBe(200)
    expect(await page.text()).toContain("api-reference-container")
    const document = await fetch(`${app.baseUrl}/api/v1/openapi.json`)
    expect(document.headers.get("content-type")).toContain("application/json")
  })

  test("/health answers without a sign-in and is never cached", api, async ({ app }) => {
    const response = await fetch(`${app.baseUrl}/health`)
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(await response.json()).toEqual({ status: "ok" })
  })
})
