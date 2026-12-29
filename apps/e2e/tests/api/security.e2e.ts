import { password, signIn, signUp, uniqueEmail, visitor } from "../../support/aruvi.ts"
import { api, describe, expect, test, onCloudflare } from "../../support/test.ts"

describe("security", () => {
  test("pages carry a content security policy and protective headers", api, async ({ app }) => {
    const page = await visitor(app.baseUrl!).fetch("/")
    expect(page.headers.get("x-content-type-options")).toBe("nosniff")
    expect(page.headers.get("x-frame-options")).toBe("DENY")
    expect(page.headers.get("cross-origin-opener-policy")).toBe("same-origin")
    expect(page.headers.get("permissions-policy")).toContain("camera=()")
    // Plain HTTP here, so browsers aren't told to insist on HTTPS.
    // Cloudflare sends one fixed set of headers, and browsers ignore this one on plain HTTP.
    if (!onCloudflare) expect(page.headers.get("strict-transport-security")).toBeNull()
    const html = await page.text()
    expect(html).toMatch(/<meta http-equiv="Content-Security-Policy" content="[^"]*script-src 'self' 'sha256-[^']+'/)
    expect(html).toContain("object-src 'none'")
  })

  test("a person sees where they're signed in and signs out the rest", api, async ({ app }) => {
    const email = uniqueEmail("sessions")
    const laptop = await signUp(app.baseUrl!, email)
    const phone = await signIn(app.baseUrl!, email)

    const listed = await laptop.json("/api/v1/me/sessions")
    expect(listed.status).toBe(200)
    expect(listed.body).toHaveLength(2)
    expect(listed.body.filter((session: { current: boolean }) => session.current)).toHaveLength(1)
    expect((await laptop.json("/api/v1/me/sessions/not-a-session", { method: "DELETE" })).status).toBe(404)

    const out = await laptop.json("/api/v1/me/sessions/sign-out-others", { method: "POST" })
    expect(out.body).toEqual({ count: 1 })
    expect((await phone.json("/api/v1/items")).status).toBe(401)
    expect((await laptop.json("/api/v1/items")).status).toBe(200)
    expect((await laptop.json("/api/v1/me/sessions")).body).toHaveLength(1)
  })

  test("wrong passwords show once in the activity log", api, async ({ app }) => {
    const email = uniqueEmail("guarded")
    const owner = await signUp(app.baseUrl!, email)
    for (let attempt = 0; attempt < 2; attempt++) {
      const refused = await visitor(app.baseUrl!).json("/api/auth/sign-in/email", { method: "POST", body: { email, password: `${password}-wrong` } })
      expect(refused.status).toBe(401)
    }
    const actions = (await owner.json("/api/v1/activity")).body.entries.map((entry: { action: string }) => entry.action)
    expect(actions).toEqual(["failed-sign-in", "sign-in"])
  })
})
