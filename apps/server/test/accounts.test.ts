import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { makeTestApp } from "./harness.ts"

describe("accounts", () => {
  let app: ReturnType<typeof makeTestApp>
  beforeEach(() => {
    app = makeTestApp()
  })
  afterEach(() => app.close())

  it("makes the first account the admin and later ones members", async () => {
    const admin = app.client()
    expect((await admin.json("/api/v1/session")).body).toMatchObject({ user: null, firstRun: true })
    expect((await admin.signUp("admin@aruvi.test")).status).toBe(200)
    expect((await admin.json("/api/v1/session")).body.user).toMatchObject({ email: "admin@aruvi.test", role: "admin" })

    const member = app.client()
    expect((await member.signUp("member@aruvi.test")).status).toBe(200)
    expect((await member.json("/api/v1/session")).body.user.role).toBe("member")
    expect((await member.json("/api/v1/admin/settings")).status).toBe(403)
  })

  it("lets the admin turn sign-ups off", async () => {
    const admin = app.client()
    await admin.signUp("admin@aruvi.test")
    const update = await admin.json("/api/v1/admin/settings", { method: "PATCH", body: { signupEnabled: false } })
    expect(update.body).toMatchObject({ signupEnabled: false, signupForcedOff: false })

    const stranger = app.client()
    expect((await stranger.json("/api/v1/session")).body.signupOpen).toBe(false)
    expect((await stranger.signUp("late@aruvi.test")).status).toBe(403)
  })

  it("rejects API calls without a session, and writes from other sites", async () => {
    const anonymous = app.client()
    expect((await anonymous.json("/api/v1/admin/users")).status).toBe(401)

    const admin = app.client()
    await admin.signUp("admin@aruvi.test")
    const crossSite = await admin.json("/api/v1/admin/settings", {
      method: "PATCH",
      headers: { origin: "https://evil.example" },
      body: { signupEnabled: true }
    })
    expect(crossSite.status).toBe(403)
  })
})

describe("sign-ups forced off", () => {
  it("still lets the first account in, then blocks everyone else", async () => {
    const app = makeTestApp({ signupForcedOff: true })
    try {
      expect((await app.client().signUp("admin@aruvi.test")).status).toBe(200)
      expect((await app.client().signUp("second@aruvi.test")).status).toBe(403)
    } finally {
      await app.close()
    }
  })
})
