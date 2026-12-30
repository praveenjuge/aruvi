import { runInDurableObject } from "cloudflare:test"
import { beforeAll, describe, expect, it } from "vitest"
import { accounts, changeSetupPassword, join, password, setUp, tokenOf, visitor } from "./visitor.ts"

const origin = "https://aruvi.someone.workers.dev"
let people = 0
/** A browser at an address of its own, so tests don't use up each other's tries. */
const browser = () => visitor(origin, `198.51.100.${++people}`)
const signIn = async (who: ReturnType<typeof visitor>, email: string, secret: string) =>
  (await who.send("/api/auth/sign-in/email", { email, password: secret })).status
const can = async (email: string, secret: string) => await signIn(browser(), email, secret) === 200
const choose = async (token: string, newPassword: string) => (await browser().send("/api/auth/reset-password", { token, newPassword })).status

const ownerEmail = "owner@example.com"
const owner = browser()
const add = async (email: string) => (await owner.send("/api/v1/admin/users", { email })).json<{ email: string; url: string; expiresAt: number; message?: string }>()
const listed = async (email: string) => (await owner.json("/api/v1/admin/users")).find((user: { email: string }) => user.email === email)

beforeAll(async () => {
  await setUp(owner, ownerEmail)
})

describe("the owner's password", () => {
  it("is the one from Cloudflare, until they change it here, and then the one from Cloudflare opens nothing", async () => {
    expect(await can(ownerEmail, password)).toBe(true)
    const change = (currentPassword: string, newPassword: string) => owner.send("/api/auth/change-password", { currentPassword, newPassword })
    expect((await change(password, "changed-in-settings")).status).toBe(200)
    expect(await can(ownerEmail, password)).toBe(false)
    // A deploy or an update starts Aruvi again with the same secret.
    await changeSetupPassword(password)
    expect(await can(ownerEmail, password)).toBe(false)
    expect(await can(ownerEmail, "changed-in-settings")).toBe(true)
  })

  it("is a new one from Cloudflare once they sign in with it, and whoever was signed in no longer is", async () => {
    const before = browser()
    expect(await signIn(before, ownerEmail, "changed-in-settings")).toBe(200)
    await changeSetupPassword("new-on-cloudflare")

    // Until then nothing changed, and nobody else can use it.
    expect((await before.fetch("/api/v1/items")).status).toBe(200)
    expect(await can(ownerEmail, "a guess at the new one")).toBe(false)
    // The right password with another email gets the same answer as any wrong one, so it gives nothing away.
    const answer = async (email: string, password: string) => {
      const refused = await browser().send("/api/auth/sign-in/email", { email, password })
      return [refused.status, await refused.text()]
    }
    expect(await answer("ownr@example.com", "new-on-cloudflare")).toEqual(await answer("ownr@example.com", "any wrong password"))
    expect((await before.fetch("/api/v1/items")).status).toBe(200)

    expect(await signIn(owner, ownerEmail.toUpperCase(), "new-on-cloudflare")).toBe(200)
    expect((await before.fetch("/api/v1/items")).status).toBe(401)
    expect(await can(ownerEmail, "changed-in-settings")).toBe(false)
    const actions = (await owner.json("/api/v1/activity")).entries.map(({ action }: { action: string }) => action)
    expect(actions).toContain("reset-password")
  })

  it("isn't taken over by the same one twice, nor by one that's missing or too short", async () => {
    await owner.send("/api/auth/change-password", { currentPassword: "new-on-cloudflare", newPassword: "changed-once-more" })
    for (const secret of ["new-on-cloudflare", "", "short"]) {
      await changeSetupPassword(secret)
      expect(await can(ownerEmail, secret)).toBe(false)
      expect(await can(ownerEmail, "changed-once-more")).toBe(true)
    }
  })

  it("still asks for the second step when that's on", async () => {
    const started = await (await owner.send("/api/auth/two-factor/enable", { password: "changed-once-more" })).json<{ totpURI: string; backupCodes: Array<string> }>()
    const secret = new URL(started.totpURI).searchParams.get("secret")!
    expect((await owner.send("/api/auth/two-factor/verify-totp", { code: await totp(secret) })).status).toBe(200)
    await changeSetupPassword("another-on-cloudflare")

    const back = browser()
    const answer = await back.send("/api/auth/sign-in/email", { email: ownerEmail, password: "another-on-cloudflare" })
    expect(await answer.json()).toMatchObject({ twoFactorRedirect: true })
    expect((await back.fetch("/api/v1/items")).status).toBe(401)
    expect((await back.send("/api/auth/two-factor/verify-backup-code", { code: started.backupCodes[0] })).status).toBe(200)
    expect((await back.fetch("/api/v1/items")).status).toBe(200)
    await back.send("/api/auth/two-factor/disable", { password: "another-on-cloudflare" })
    expect(await signIn(owner, ownerEmail, "another-on-cloudflare")).toBe(200)
  })
})

describe("a personal link", () => {
  it("lets someone the admin added choose a password, once, and nobody is in before that", async () => {
    const { email, url, expiresAt } = await add("  Sam@Example.com ")
    expect(email).toBe("sam@example.com")
    expect(url).toMatch(`${origin}/password?token=`)
    expect(Math.round((expiresAt - Date.now()) / 86_400_000)).toBe(7)
    expect(await listed(email)).toMatchObject({ joined: false, role: "member" })
    for (const guess of ["", password, "a guess at it"]) expect(await can(email, guess)).toBe(false)

    const token = tokenOf(url)
    expect((await browser().json(`/api/v1/session?link=${token}`)).linkFor).toBe(email)
    expect((await browser().json("/api/v1/session?link=wrong")).linkFor).toBeNull()
    expect(await choose(token, "short")).toBe(400)
    // Opened twice at once, it still works once.
    expect((await Promise.all([choose(token, "sams-password-1"), choose(token, "sams-password-2")])).toSorted((a, b) => a - b)).toEqual([200, 400])
    expect((await browser().json(`/api/v1/session?link=${token}`)).linkFor).toBeNull()
    expect(await listed(email)).toMatchObject({ joined: true, role: "member" })
    expect((await Promise.all([can(email, "sams-password-1"), can(email, "sams-password-2")])).filter(Boolean)).toHaveLength(1)
  })

  it("isn't kept, only a hash of it", async () => {
    const token = tokenOf((await add("kept@example.com")).url)
    const rows = await runInDurableObject(accounts(), (_, state) => JSON.stringify(state.storage.sql.exec("SELECT * FROM verification").toArray()))
    expect(rows).not.toContain(token)
  })

  it("is replaced by a new one, for a day once they have a library, and signs them out everywhere", async () => {
    const pat = browser()
    const id = await join(owner, pat, "pat@example.com")
    const make = async () => (await owner.send(`/api/v1/admin/users/${id}/link`, {})).json<{ url: string; expiresAt: number }>()
    const older = await make()
    const newer = await make()
    expect(Math.round((newer.expiresAt - Date.now()) / 3_600_000)).toBe(24)
    expect(await choose(tokenOf(older.url), "with-the-older-link")).toBe(400)
    expect((await pat.fetch("/api/v1/items")).status).toBe(200)
    expect(await choose(tokenOf(newer.url), "with-the-newer-link")).toBe(200)
    expect((await pat.fetch("/api/v1/items")).status).toBe(401)
    expect(await can("pat@example.com", "with-the-newer-link")).toBe(true)

    // Changing it themselves ends a link that's still out.
    await signIn(pat, "pat@example.com", "with-the-newer-link")
    const unused = await make()
    await pat.send("/api/auth/change-password", { currentPassword: "with-the-newer-link", newPassword: "chosen-by-myself" })
    expect(await choose(tokenOf(unused.url), "with-an-old-link")).toBe(400)
  })

  it("stops with the person it's for, and is never for the admin or an email that's taken", async () => {
    const { url } = await add("gone@example.com")
    const { id } = await listed("gone@example.com")
    expect((await owner.fetch(`/api/v1/admin/users/${id}`, { method: "DELETE" })).status).toBe(204)
    expect((await browser().json(`/api/v1/session?link=${tokenOf(url)}`)).linkFor).toBeNull()
    expect(await choose(tokenOf(url), "still-trying-to-join")).toBe(400)

    expect((await owner.send(`/api/v1/admin/users/${(await listed(ownerEmail)).id}/link`, {})).status).toBe(400)
    expect((await owner.send("/api/v1/admin/users/nobody/link", {})).status).toBe(404)
    for (const email of [ownerEmail, "sam@example.com", "not an email", "a@b"]) expect((await owner.send("/api/v1/admin/users", { email })).status, email).toBe(400)
  })

  it("keeps their place: nobody else can sign up with their email, even when anyone can join", async () => {
    await add("reserved@example.com")
    await owner.fetch("/api/v1/admin/limits", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ signup: "open" }) })
    expect((await browser().send("/api/auth/sign-up/email", { email: "reserved@example.com", password })).status).toBe(422)
    expect(await can("reserved@example.com", password)).toBe(false)
    expect((await browser().send("/api/auth/sign-up/email", { email: "anyone@example.com", password })).status).toBe(200)
  })
})

it("once the admin is gone, so are the links they made, and nobody who hasn't joined becomes the admin", async () => {
  const { url } = await add("waiting@example.com")
  expect((await owner.send("/api/auth/delete-user", { password: "another-on-cloudflare" })).status).toBe(200)
  expect(await choose(tokenOf(url), "too-late-to-join")).toBe(400)
  const next = browser()
  expect((await next.send("/api/auth/sign-up/email", { email: "next@example.com", password })).status).toBe(200)
  expect((await next.json("/api/v1/session")).user.role).toBe("member")
})

/** The code an authenticator app shows now. */
const totp = async (secret: string) => {
  const bits = Array.from(secret.replace(/=+$/, "").toUpperCase(), (char) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(char).toString(2).padStart(5, "0")).join("")
  const key = await crypto.subtle.importKey("raw", Uint8Array.from(bits.match(/.{8}/g)!, (byte) => parseInt(byte, 2)), { name: "HMAC", hash: "SHA-1" }, false, ["sign"])
  const counter = new DataView(new ArrayBuffer(8))
  counter.setBigUint64(0, BigInt(Math.floor(Date.now() / 30_000)))
  const mac = new DataView(await crypto.subtle.sign("HMAC", key, counter.buffer))
  return `${(mac.getUint32(mac.getUint8(19) & 0xf) & 0x7fffffff) % 1_000_000}`.padStart(6, "0")
}
