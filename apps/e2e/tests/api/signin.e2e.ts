import { connectAgent, password, visitor } from "../../support/aruvi.ts"
import { api, describe, expect, test } from "../../support/test.ts"

describe("a changed password", () => {
  test("leaves connected agents working, and able to renew their sign-in", api, async ({ app, person }) => {
    const agent = await connectAgent(person)
    const changed = await person.json("/api/auth/change-password", {
      method: "POST",
      body: { currentPassword: password, newPassword: "a-brand-new-password", revokeOtherSessions: true }
    })
    expect(changed.status).toBe(200)
    const itemsWith = async (token: string) =>
      (await visitor(app.baseUrl!).fetch("/api/v1/items", { headers: { authorization: `Bearer ${token}` } })).status
    expect(await itemsWith(agent.access_token)).toBe(200)
    const renewed = await fetch(`${app.baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: agent.refresh_token!, client_id: "aruvi-cli" })
    })
    expect(renewed.status).toBe(200)
    expect(await itemsWith((await renewed.json()).access_token)).toBe(200)
  })
})
