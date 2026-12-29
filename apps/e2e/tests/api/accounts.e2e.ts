import { adminEmail, password, setupPassword, signUp, uniqueEmail, visitor } from "../../support/aruvi.ts"
import { api, describe, expect, test } from "../../support/test.ts"

describe("accounts", () => {
  test("the first account is the admin, and later ones are members", api, async ({ fresh }) => {
    const stranger = visitor(fresh.origin)
    expect((await stranger.json("/api/v1/session")).body).toMatchObject({ user: null, firstRun: true })
    const admin = await signUp(fresh.origin, adminEmail)
    expect((await admin.json("/api/v1/session")).body.user).toMatchObject({ email: adminEmail, role: "admin" })

    const member = await signUp(fresh.origin)
    expect((await member.json("/api/v1/session")).body.user.role).toBe("member")
    expect((await member.json("/api/v1/admin/settings")).status).toBe(403)
    expect((await member.json("/api/v1/admin/users")).status).toBe(403)
  })

  test("after the first account, nobody gets in without an invite link", api, async ({ fresh }) => {
    await signUp(fresh.origin, adminEmail)
    const stranger = visitor(fresh.origin)
    expect((await stranger.json("/api/v1/session")).body.signupOpen).toBe(false)
    // The setup password only makes the first account.
    const refused = await stranger.json("/api/auth/sign-up/email", { method: "POST", body: { email: uniqueEmail("late"), password, setupPassword } })
    expect(refused.status).toBe(403)
  })

  test("the API refuses calls without a session, and writes from other sites", api, async ({ app, admin }) => {
    const anonymous = visitor(app.baseUrl!)
    expect((await anonymous.json("/api/v1/items")).status).toBe(401)
    expect((await anonymous.json("/api/v1/admin/users")).status).toBe(401)
    const crossSite = await admin.json("/api/v1/admin/settings", {
      method: "PATCH",
      headers: { origin: "https://evil.example" },
      body: { updateCheck: true }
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
