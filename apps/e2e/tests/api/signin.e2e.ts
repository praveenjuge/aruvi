import { createHmac } from "node:crypto"
import { connectAgent, password, signUp, uniqueEmail, visitor } from "../../support/aruvi.ts"
import { api, describe, expect, test } from "../../support/test.ts"

/** The code an authenticator app shows now, from an `otpauth://` link. */
const totp = (uri: string, at = Date.now()) => {
  const secret = new URL(uri).searchParams.get("secret")!
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
  let bits = ""
  for (const char of secret.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(char).toString(2).padStart(5, "0")
  const key = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)))
  const mac = createHmac("sha1", key).update(counter).digest()
  const offset = mac[mac.length - 1]! & 0xf
  return ((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0")
}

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

describe("two-step sign-in", () => {
  test("asks for a code from the app after the password, or a backup code", api, async ({ app }) => {
    const origin = app.baseUrl!
    const email = uniqueEmail("two-step")
    const me = await signUp(origin, email)

    expect((await me.json("/api/auth/two-factor/enable", { method: "POST", body: { password: "wrong-password" } })).status).toBe(400)
    const started = await me.json("/api/auth/two-factor/enable", { method: "POST", body: { password } })
    expect(started.status).toBe(200)
    const { totpURI, backupCodes } = started.body as { totpURI: string; backupCodes: Array<string> }
    expect(totpURI).toMatch(/^otpauth:\/\/totp\/Aruvi:/)
    expect(backupCodes).toHaveLength(10)

    // Not on until a code from the app checks out.
    expect((await visitor(origin).json("/api/auth/sign-in/email", { method: "POST", body: { email, password } })).body.twoFactorRedirect).toBeUndefined()
    expect((await me.json("/api/auth/two-factor/verify-totp", { method: "POST", body: { code: totp(totpURI) } })).status).toBe(200)

    const browser = visitor(origin)
    const signingIn = await browser.json("/api/auth/sign-in/email", { method: "POST", body: { email, password } })
    expect(signingIn.body).toMatchObject({ twoFactorRedirect: true, twoFactorMethods: ["totp"] })
    expect((await browser.json("/api/v1/session")).body.user).toBeNull()
    expect((await browser.json("/api/auth/two-factor/verify-totp", { method: "POST", body: { code: "000000" } })).status).toBe(401)
    expect((await browser.json("/api/auth/two-factor/verify-totp", { method: "POST", body: { code: totp(totpURI) } })).status).toBe(200)
    expect((await browser.json("/api/v1/session")).body.user.email).toBe(email)

    // A backup code works once.
    const phoneless = visitor(origin)
    await phoneless.json("/api/auth/sign-in/email", { method: "POST", body: { email, password } })
    expect((await phoneless.json("/api/auth/two-factor/verify-backup-code", { method: "POST", body: { code: backupCodes[0] } })).status).toBe(200)
    expect((await phoneless.json("/api/v1/session")).body.user.email).toBe(email)
    const again = visitor(origin)
    await again.json("/api/auth/sign-in/email", { method: "POST", body: { email, password } })
    expect((await again.json("/api/auth/two-factor/verify-backup-code", { method: "POST", body: { code: backupCodes[0] } })).status).toBe(401)

    // The activity log counts a sign-in when the code checks out, not at the password:
    // signing up, the sign-in before it was on, the app's code and the backup code.
    const actions = (await me.json("/api/v1/activity")).body.entries.map((entry: { action: string }) => entry.action)
    expect(actions.filter((action: string) => action === "sign-in")).toHaveLength(4)

    // Turning it off asks for the password, and then the password is enough again.
    expect((await me.json("/api/auth/two-factor/disable", { method: "POST", body: { password } })).status).toBe(200)
    const plain = await visitor(origin).json("/api/auth/sign-in/email", { method: "POST", body: { email, password } })
    expect(plain.body.twoFactorRedirect).toBeUndefined()
    expect(plain.body.user.email).toBe(email)
  })

  test("a code without a password first gets nowhere", api, async ({ app }) => {
    const response = await visitor(app.baseUrl!).json("/api/auth/two-factor/verify-totp", { method: "POST", body: { code: "123456" } })
    expect(response.status).toBe(401)
  })
})
