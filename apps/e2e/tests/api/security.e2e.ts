import { password, signIn, signUp, uniqueEmail, visitor } from "../../support/aruvi.ts"
import { api, describe, expect, test } from "../../support/test.ts"

describe("security", () => {
  test("the built page carries a content security policy", api, async ({ app }) => {
    const html = await (await visitor(app.baseUrl!).fetch("/")).text()
    expect(html).toMatch(/<meta http-equiv="Content-Security-Policy" content="[^"]*script-src 'self' 'sha256-[^']+'/)
    expect(html).toContain("object-src 'none'")
  })

  test("the API reference is a page Cloudflare serves, and its document an answer", api, async ({ app }) => {
    const page = await fetch(`${app.baseUrl}/api/v1/docs`)
    expect(page.status).toBe(200)
    expect(await page.text()).toContain("api-reference-container")
    const document = await fetch(`${app.baseUrl}/api/v1/openapi.json`)
    expect(document.headers.get("content-type")).toContain("application/json")
  })

  test("a person sees where they're signed in and signs out the rest", api, async ({ app }) => {
    const email = uniqueEmail("sessions")
    const laptop = await signUp(app.baseUrl!, email)
    const phone = await signIn(app.baseUrl!, email)

    const listed = await laptop.json("/api/v1/account/sessions")
    expect(listed.status).toBe(200)
    expect(listed.body).toHaveLength(2)
    expect(listed.body.filter((session: { current: boolean }) => session.current)).toHaveLength(1)
    expect((await laptop.json("/api/v1/account/sessions/not-a-session", { method: "DELETE" })).status).toBe(404)

    const out = await laptop.json("/api/v1/account/sessions/sign-out-others", { method: "POST" })
    expect(out.body).toEqual({ count: 1 })
    expect((await phone.json("/api/v1/items")).status).toBe(401)
    expect((await laptop.json("/api/v1/items")).status).toBe(200)
    expect((await laptop.json("/api/v1/account/sessions")).body).toHaveLength(1)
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
