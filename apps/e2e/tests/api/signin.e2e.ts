import { createHmac } from "node:crypto"
import { adminEmail, connectAgent, password, signUp, uniqueEmail, visitor } from "../../support/aruvi.ts"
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

describe("invite links", () => {
  test("are the only way in, and work once", api, async ({ fresh }) => {
    const admin = await signUp(fresh.origin, adminEmail)
    const made = await admin.json("/api/v1/admin/invites", { method: "POST" })
    expect(made.status).toBe(200)
    const token = new URL(made.body.url).searchParams.get("invite")!
    expect(made.body.url).toBe(`${fresh.origin}/signup?invite=${token}`)
    expect((await admin.json("/api/v1/admin/invites")).body).toHaveLength(1)

    const guest = visitor(fresh.origin)
    expect((await guest.json(`/api/v1/session?invite=${token}`)).body.signupOpen).toBe(true)
    expect((await guest.json("/api/v1/session?invite=wrong")).body.signupOpen).toBe(false)
    const signUpWith = (invite: string) =>
      visitor(fresh.origin).json("/api/auth/sign-up/email", {
        method: "POST",
        headers: { "x-aruvi-invite": invite },
        body: { email: uniqueEmail("invited"), password }
      })
    expect((await signUpWith("wrong")).status).toBe(403)
    const joined = await signUpWith(token)
    expect(joined.status).toBe(200)

    // The link is spent, and the new account is a member.
    expect((await signUpWith(token)).status).toBe(403)
    expect((await guest.json(`/api/v1/session?invite=${token}`)).body.signupOpen).toBe(false)
    expect((await admin.json("/api/v1/admin/invites")).body).toHaveLength(0)
    const users = (await admin.json("/api/v1/admin/users")).body as Array<{ email: string; role: string }>
    expect(users.find((user) => user.email === joined.body.user.email)?.role).toBe("member")
  })

  test("a link turned off or used for a taken email stays as it should", api, async ({ fresh }) => {
    const admin = await signUp(fresh.origin, adminEmail)
    const first = await admin.json("/api/v1/admin/invites", { method: "POST" })
    const token = new URL(first.body.url).searchParams.get("invite")!

    // A sign-up that fails doesn't spend the link.
    const taken = await visitor(fresh.origin).json("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "x-aruvi-invite": token },
      body: { email: adminEmail, password }
    })
    expect(taken.status).not.toBe(200)
    expect((await visitor(fresh.origin).json(`/api/v1/session?invite=${token}`)).body.signupOpen).toBe(true)

    expect((await admin.json(`/api/v1/admin/invites/${first.body.invite.id}`, { method: "DELETE" })).status).toBe(204)
    expect((await visitor(fresh.origin).json(`/api/v1/session?invite=${token}`)).body.signupOpen).toBe(false)

    const uninvited = await visitor(fresh.origin).json("/api/auth/sign-up/email", { method: "POST", body: { email: uniqueEmail("member"), password } })
    expect(uninvited.status).toBe(403)
  })

  test("only the admin makes them", api, async ({ person }) => {
    expect((await person.json("/api/v1/admin/invites", { method: "POST" })).status).toBe(403)
    expect((await person.json("/api/v1/admin/invites")).status).toBe(403)
  })
})

describe("reset links", () => {
  const tokenOf = (url: string) => new URL(url).searchParams.get("token")!
  const choose = (origin: string, token: string, newPassword: string) =>
    visitor(origin).json("/api/auth/reset-password", { method: "POST", body: { token, newPassword } })

  test("a newer link turns the older one off, and each works once", api, async ({ admin, person }) => {
    const { id } = (await person.json("/api/v1/session")).body.user
    const make = async () => tokenOf((await admin.json(`/api/v1/admin/users/${id}/reset-link`, { method: "POST" })).body.url)
    const older = await make()
    const newer = await make()
    const resetFor = async (token: string) => (await visitor(admin.origin).json(`/api/v1/session?reset=${token}`)).body.resetFor
    expect(await resetFor(older)).toBeNull()
    expect(await resetFor(newer)).toBe(person.email)

    expect((await choose(admin.origin, older, "chosen-with-the-old-link")).status).toBe(400)
    expect((await choose(admin.origin, newer, "chosen-with-the-new-link")).status).toBe(200)
    expect((await choose(admin.origin, newer, "chosen-a-second-time")).status).toBe(400)
    expect(await resetFor(newer)).toBeNull()

    const signInWith = (secret: string) =>
      visitor(admin.origin).json("/api/auth/sign-in/email", { method: "POST", body: { email: person.email, password: secret } })
    expect((await signInWith(password)).status).toBe(401)
    expect((await signInWith("chosen-with-the-new-link")).status).toBe(200)
  })

  test("only the admin makes them, for someone else", api, async ({ admin, person }) => {
    const mine = (await person.json("/api/v1/session")).body.user.id
    const admins = (await admin.json("/api/v1/session")).body.user.id
    expect((await person.json(`/api/v1/admin/users/${mine}/reset-link`, { method: "POST" })).status).toBe(403)
    expect((await admin.json(`/api/v1/admin/users/${admins}/reset-link`, { method: "POST" })).status).toBe(400)
    expect((await admin.json("/api/v1/admin/users/nobody/reset-link", { method: "POST" })).status).toBe(404)
  })
})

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
