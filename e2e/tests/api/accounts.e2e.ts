import { adminEmail, failure, signUp, startAruvi, uniqueEmail, visitor } from "../../support/aruvi.ts"
import { api, describe, expect, test } from "../../support/test.ts"

describe("accounts", () => {
  test("the first account is the admin, and later ones are members", api, async ({ fresh }) => {
    const stranger = visitor(fresh.origin)
    expect((await stranger.json("/api/v1/session")).body).toMatchObject({ user: null, firstRun: true })
    const admin = await signUp(fresh.origin, adminEmail, "Admin")
    expect((await admin.json("/api/v1/session")).body.user).toMatchObject({ email: adminEmail, role: "admin" })

    const member = await signUp(fresh.origin)
    expect((await member.json("/api/v1/session")).body.user.role).toBe("member")
    expect((await member.json("/api/v1/admin/settings")).status).toBe(403)
    expect((await member.json("/api/v1/admin/users")).status).toBe(403)
  })

  test("the admin turns sign-ups off", api, async ({ fresh }) => {
    const admin = await signUp(fresh.origin, adminEmail, "Admin")
    const update = await admin.json("/api/v1/admin/settings", { method: "PATCH", body: { signupEnabled: false } })
    expect(update.body).toMatchObject({ signupEnabled: false, signupForcedOff: false })

    const stranger = visitor(fresh.origin)
    expect((await stranger.json("/api/v1/session")).body.signupOpen).toBe(false)
    const refused = await stranger.json("/api/auth/sign-up/email", { method: "POST", body: { email: uniqueEmail("late"), password: "test-password-123", name: "Late" } })
    expect(refused.status).toBe(403)
  })

  test("ARUVI_DISABLE_SIGNUP lets the first account in, then nobody else", api, async () => {
    const aruvi = await startAruvi({ ARUVI_DISABLE_SIGNUP: "true" })
    try {
      await signUp(aruvi.origin, adminEmail, "Admin")
      expect(await failure(signUp(aruvi.origin))).toMatch(/403/)
    } finally {
      await aruvi.stop()
    }
  })

  test("the API refuses calls without a session, and writes from other sites", api, async ({ app, admin }) => {
    const anonymous = visitor(app.baseUrl!)
    expect((await anonymous.json("/api/v1/items")).status).toBe(401)
    expect((await anonymous.json("/api/v1/admin/users")).status).toBe(401)
    const crossSite = await admin.json("/api/v1/admin/settings", {
      method: "PATCH",
      headers: { origin: "https://evil.example" },
      body: { signupEnabled: true }
    })
    expect(crossSite.status).toBe(403)
  })

  test("/health answers without a sign-in and is never cached", api, async ({ app }) => {
    const response = await fetch(`${app.baseUrl}/health`)
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(await response.json()).toEqual({ status: "ok" })
  })
})
