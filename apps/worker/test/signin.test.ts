import { runInDurableObject } from "cloudflare:test"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { accounts, accountsWith, inbox, linkIn, mailTo, password, setLimits, signUp, tokenOf, visitor } from "./visitor.ts"

const origin = "https://aruvi.someone.workers.dev"
let people = 0
/** A browser at an address of its own, so tests don't use up each other's tries. */
const browser = () => visitor(origin, `198.51.100.${++people}`)
type Browser = ReturnType<typeof browser>

const ownerEmail = "owner@example.com"
const owner = browser()

/** The whole answer, to compare what two people see. */
const answer = async (response: Promise<Response>) => {
  const { status, headers, text } = await response.then(async (r) => ({ status: r.status, headers: Object.fromEntries(r.headers), text: await r.text() }))
  return { status, headers, text }
}
const register = (email: string, who: Browser = browser(), extra: Record<string, unknown> = {}) => who.send("/api/auth/register", { email, ...extra })
const forgot = (email: string, who: Browser = browser(), extra: Record<string, unknown> = {}) => who.send("/api/auth/request-password-reset", { email, ...extra })
const joinWith = async (token: string, newPassword = password) => (await browser().send("/api/auth/join", { token, newPassword })).status
const resetWith = async (token: string, newPassword: string) => (await browser().send("/api/auth/reset-password", { token, newPassword })).status
const signIn = async (who: Browser, email: string, secret: string) => (await who.send("/api/auth/sign-in/email", { email, password: secret })).status
const can = async (email: string, secret = password) => await signIn(browser(), email, secret) === 200
const session = (token?: string) => browser().json(`/api/v1/session${token === undefined ? "" : `?link=${token}`}`)
const listed = async (email: string) => (await owner.json("/api/v1/admin/users")).find((user: { email: string }) => user.email === email)
/** Emails go out after the answer, so one that never comes takes a moment to be sure of. */
const noMail = async () => {
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(inbox).toEqual([])
}
const later = (minutes: number) => vi.spyOn(Date, "now").mockReturnValue(Date.now() + minutes * 60_000)

describe("before the admin has an account", () => {
  // The first request loads the whole app.
  beforeAll(async () => { await session() })

  it("nobody can get an email while the addresses aren't filled in, and the pages say so", async () => {
    for (const standIns of [{ ADMIN_EMAIL: "" }, { ADMIN_EMAIL: ownerEmail, EMAIL_FROM: "" }, { ADMIN_EMAIL: ownerEmail, EMAIL_FROM: "not an address" }]) {
      await accountsWith(standIns)
      expect(await session()).toEqual({ user: null, registration: "admin", email: "missing", linkFor: null })
      for (const ask of [register, forgot]) expect((await ask(ownerEmail)).status).toBe(403)
    }
    await noMail()
  })

  it("only the admin's email gets one, and nothing tells which that is", async () => {
    await accountsWith({ ADMIN_EMAIL: " Owner@Example.com " })
    for (const ask of [register, forgot]) {
      const others = await answer(ask("stranger@example.com"))
      expect(others.status).toBe(200)
      expect(await answer(ask(ownerEmail))).toEqual(others)
      expect(linkIn(await mailTo(ownerEmail))).toContain("/password?token=")
      await noMail()
    }
    const seen = JSON.stringify(await session())
    expect(seen).not.toContain("example.com")
  })

  it("says so when Cloudflare turns an email down, and stops saying it once one goes out", async () => {
    let code: string | undefined = "E_SENDER_DOMAIN_NOT_CONFIGURED"
    const send = vi.fn(async () => {
      if (code !== undefined) throw Object.assign(new Error("No."), { code })
    })
    await accountsWith({ ADMIN_EMAIL: ownerEmail, EMAIL: { send } as unknown as SendEmail })
    expect((await session()).email).toBe("ready")
    expect((await register(ownerEmail)).status).toBe(200)
    await vi.waitFor(async () => expect((await session()).email).toBe("refused"))
    // Bad luck with one email doesn't mean there's something to set up.
    code = undefined
    await register(ownerEmail)
    await vi.waitFor(async () => expect((await session()).email).toBe("ready"))
    code = "E_RATE_LIMIT_EXCEEDED"
    await register(ownerEmail)
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3))
    expect((await session()).email).toBe("ready")
  })

  it("the admin creates their account behind the link, and nobody else becomes the admin", async () => {
    await accountsWith({ ADMIN_EMAIL: ownerEmail })
    const id = await signUp(owner, ownerEmail)
    expect((await owner.json("/api/v1/session")).user).toEqual({ id, email: ownerEmail, role: "admin" })
    expect((await session()).registration).toBe("closed")
    // The first library loads the rest of the app.
  }, 30_000)
})

describe("creating an account", () => {
  beforeAll(async () => { await setLimits(owner, { signup: "closed" }) })

  it("is refused by the server while registration is off, the same for everyone", async () => {
    const answers = await Promise.all(["new@example.com", ownerEmail].map((email) => answer(register(email))))
    expect(answers[0]!.status).toBe(403)
    expect(answers[1]).toEqual(answers[0])
    await noMail()
  })

  it("needs the link from the email, and Better Auth's own ways around it are closed", async () => {
    await setLimits(owner, { signup: "open" })
    const email = "sam@example.com"
    expect((await browser().send("/api/auth/sign-up/email", { email, password, name: "Sam" })).status).toBe(404)
    for (const path of ["/api/auth/send-verification-email", "/api/auth/verify-email"]) expect((await browser().send(path, { email })).status).toBe(404)

    // Someone else types Sam's email first, with whatever they like next to it.
    expect((await register(email, browser(), { password: "a stranger's password", newPassword: "a stranger's password", callbackURL: "/", role: "admin" })).status).toBe(200)
    const strangers = tokenOf(await mailTo(email))
    expect(await can(email, "a stranger's password")).toBe(false)
    expect(await listed(email)).toBeUndefined()

    expect((await register(` ${email.toUpperCase()} `)).status).toBe(200)
    const token = tokenOf(await mailTo(email))
    expect((await session(token)).linkFor).toEqual({ email, joining: true })
    expect(await joinWith(token, "short")).toBe(400)
    // Opened twice at once, it still works once.
    expect((await Promise.all([joinWith(token, "sams-password-1"), joinWith(token, "sams-password-2")])).toSorted((a, b) => a - b)).toEqual([200, 400])
    expect(await listed(email)).toMatchObject({ role: "member" })
    expect((await Promise.all(["sams-password-1", "sams-password-2"].map((secret) => can(email, secret)))).filter(Boolean)).toHaveLength(1)

    // Nothing the stranger set off works any more.
    expect((await session(strangers)).linkFor).toBeNull()
    expect(await joinWith(strangers, "a stranger's password")).toBe(400)
    expect(await can(email, "a stranger's password")).toBe(false)
  })

  it("gives the same answer to someone who has an account, whose email then says how to get in", async () => {
    const [known, unknown] = [await answer(register("sam@example.com")), await answer(register("nobody-yet@example.com"))]
    expect(known).toEqual(unknown)
    const mail = await mailTo("sam@example.com")
    expect(mail.subject).toBe("Choose a new Aruvi password")
    expect(await resetWith(tokenOf(mail), password)).toBe(200)
    expect((await mailTo("nobody-yet@example.com")).subject).toBe("Create your Aruvi account")
  })

  it("stops with registration: a link that's still out makes no account", async () => {
    await register("late@example.com")
    const token = tokenOf(await mailTo("late@example.com"))
    await setLimits(owner, { signup: "closed" })
    expect((await session(token)).linkFor).toBeNull()
    expect(await joinWith(token)).toBe(400)
    expect(await listed("late@example.com")).toBeUndefined()
  })

  it("keeps someone out whose email was never confirmed, however their account got there", async () => {
    await setLimits(owner, { signup: "open" })
    const kim = browser()
    await signUp(kim, "kim@example.com")
    await runInDurableObject(accounts(), (_, state) => void state.storage.sql.exec("UPDATE user SET emailVerified = 0 WHERE email = 'kim@example.com'"))
    expect(await can("kim@example.com")).toBe(false)
  })
})

describe("a link", () => {
  const pat = browser()
  const email = "pat@example.com"
  beforeAll(async () => {
    await setLimits(owner, { signup: "open" })
    await signUp(pat, email)
  })
  const link = async () => {
    await forgot(email)
    return tokenOf(await mailTo(email))
  }

  it("for a new password gives nothing away about who has an account", async () => {
    const [known, unknown] = [await answer(forgot(email)), await answer(forgot("nobody@example.com"))]
    expect(known).toEqual(unknown)
    await mailTo(email)
    await noMail()
  })

  it("works once, and signs out every browser", async () => {
    const [token, other] = [await link(), await link()]
    expect((await session(token)).linkFor).toEqual({ email, joining: false })
    expect((await pat.fetch("/api/v1/items")).status).toBe(200)
    expect(await resetWith(token, "with-the-first-link")).toBe(200)
    expect((await pat.fetch("/api/v1/items")).status).toBe(401)
    for (const used of [token, other]) expect(await resetWith(used, "with-it-once-more")).toBe(400)
    expect(await can(email, "with-the-first-link")).toBe(true)
    await signIn(pat, email, "with-the-first-link")
    expect((await pat.json("/api/v1/activity")).entries.map(({ action }: { action: string }) => action)).toContain("reset-password")
  })

  it("stops after an hour, or once they change the password themselves", async () => {
    await accountsWith({ ADMIN_EMAIL: ownerEmail })
    const old = await link()
    await register("slow@example.com")
    const slow = tokenOf(await mailTo("slow@example.com"))
    const clock = later(61)
    // A mocked clock stands still only for this.
    try {
      expect((await session(old)).linkFor).toBeNull()
      expect((await session(slow)).linkFor).toBeNull()
      const rows = await runInDurableObject(accounts(), (_, state) => state.storage.sql.exec("SELECT expiresAt FROM verification").toArray())
      for (const { expiresAt } of rows) expect(new Date(expiresAt as string).getTime()).toBeLessThanOrEqual(Date.now())
    } finally {
      clock.mockRestore()
    }
    await signIn(pat, email, "with-the-first-link")
    await pat.send("/api/auth/change-password", { currentPassword: "with-the-first-link", newPassword: password })
    expect(await resetWith(old, "with-an-old-link")).toBe(400)
  })

  it("isn't kept, only a hash of it", async () => {
    const tokens = [await link()]
    await register("kept@example.com")
    tokens.push(tokenOf(await mailTo("kept@example.com")))
    const rows = await runInDurableObject(accounts(), (_, state) => JSON.stringify(state.storage.sql.exec("SELECT * FROM verification").toArray()))
    for (const token of tokens) expect(rows).not.toContain(token)
  })

  it("always leads to Aruvi's own address, and the email repeats nothing a stranger typed", async () => {
    await accountsWith({ ADMIN_EMAIL: ownerEmail })
    const elsewhere = { "x-forwarded-host": "evil.example", "x-forwarded-proto": "http", forwarded: "host=evil.example", "accept-language": "<b>evil.example" }
    await browser().send("/api/auth/request-password-reset", { email }, elsewhere)
    await browser().send("/api/auth/register", { email: "typed@example.com", name: "evil.example", callbackURL: "/evil.example" }, elsewhere)
    for (const mail of [await mailTo(email), await mailTo("typed@example.com")]) {
      expect(new URL(linkIn(mail)).origin).toBe(origin)
      expect(JSON.stringify(mail)).not.toContain("evil.example")
      expect(mail.html).toContain(linkIn(mail))
    }
    expect((await forgot(email, browser(), { redirectTo: "https://evil.example" })).status).toBe(403)
    await noMail()
  })

  it("is in the language of the browser that asked", async () => {
    await browser().send("/api/auth/request-password-reset", { email }, { "accept-language": "xx, ta-IN;q=0.9, en;q=0.8" })
    expect((await mailTo(email)).html).toContain("lang=\"ta\"")
  })

  it("can't be asked for over and over, from one place or for one person", async () => {
    await accountsWith({ ADMIN_EMAIL: ownerEmail })
    for (const ask of [register, forgot]) {
      const one = browser()
      const statuses: Array<number> = []
      for (let n = 0; n < 7; n++) statuses.push((await ask(`many-${n}@example.com`, one)).status)
      expect(statuses.at(-1)).toBe(429)
    }
    await vi.waitFor(() => expect(inbox.length).toBeGreaterThanOrEqual(5))
    inbox.length = 0
    for (let n = 0; n < 8; n++) expect((await forgot(email)).status).toBe(200)
    await vi.waitFor(() => expect(inbox).toHaveLength(5))
    inbox.length = 0
    await noMail()
  })
})

describe("the admin", () => {
  it("emails someone a link for a new password, and until it's used the old one works", async () => {
    await accountsWith({ ADMIN_EMAIL: ownerEmail })
    const { id } = await listed("sam@example.com")
    const send = (who: Browser, id: string) => who.send(`/api/v1/admin/users/${id}/password`, {})
    const sent = await send(owner, id)
    expect([sent.status, await sent.text()]).toEqual([204, ""])
    expect(await can("sam@example.com")).toBe(true)
    expect(await resetWith(tokenOf(await mailTo("sam@example.com")), "sams-new-password")).toBe(200)
    expect(await can("sam@example.com")).toBe(false)

    const sam = browser()
    await signIn(sam, "sam@example.com", "sams-new-password")
    expect((await send(sam, id)).status).toBe(403)
    // Someone at the admin's open browser mustn't be able to take the account over.
    expect((await send(owner, (await listed(ownerEmail)).id)).status).toBe(400)
    expect((await send(owner, "nobody")).status).toBe(404)
    await noMail()
  })

  it("hears it when the email doesn't go out", async () => {
    const { id } = await listed("sam@example.com")
    await accountsWith({ ADMIN_EMAIL: ownerEmail, EMAIL: { send: async () => { throw Object.assign(new Error("No."), { code: "E_RECIPIENT_PLAN_RESTRICTED" }) } } as unknown as SendEmail })
    const refused = await owner.send(`/api/v1/admin/users/${id}/password`, {})
    expect(refused.status).toBe(400)
    expect(await refused.text()).toContain("email is set up")
    expect((await session()).email).toBe("refused")
    // Whoever has a password still gets in.
    expect(await can(ownerEmail)).toBe(true)
  })

  it("still has two-step sign-in after a new password", async () => {
    await accountsWith({ ADMIN_EMAIL: ownerEmail })
    const started = await (await owner.send("/api/auth/two-factor/enable", { password })).json<{ totpURI: string; backupCodes: Array<string> }>()
    const secret = new URL(started.totpURI).searchParams.get("secret")!
    expect((await owner.send("/api/auth/two-factor/verify-totp", { code: await totp(secret) })).status).toBe(200)
    await forgot(ownerEmail)
    expect(await resetWith(tokenOf(await mailTo(ownerEmail)), "after-forgetting-it")).toBe(200)

    const response = await owner.send("/api/auth/sign-in/email", { email: ownerEmail, password: "after-forgetting-it" })
    expect(await response.json()).toMatchObject({ twoFactorRedirect: true })
    expect((await owner.fetch("/api/v1/items")).status).toBe(401)
    expect((await owner.send("/api/auth/two-factor/verify-backup-code", { code: started.backupCodes[0] })).status).toBe(200)
    expect((await owner.fetch("/api/v1/items")).status).toBe(200)
    expect((await owner.send("/api/auth/two-factor/disable", { password: "after-forgetting-it" })).status).toBe(200)
  })

  it("moves to another email on Cloudflare with their library, only once a link there is used", async () => {
    await signIn(owner, ownerEmail, "after-forgetting-it")
    expect((await owner.send("/api/v1/items/notes", { note: "Mine before and after" })).status).toBe(200)
    await setLimits(owner, { signup: "closed" })
    const next = "owner@new.example.com"
    await accountsWith({ ADMIN_EMAIL: next })
    const before = await listed(ownerEmail)
    expect(before.role).toBe("admin")
    expect(await can(ownerEmail, "after-forgetting-it")).toBe(true)

    // Registration is off, so this is the way in. It says as little as ever.
    expect(await answer(forgot(next))).toEqual(await answer(forgot("nobody@example.com")))
    const token = tokenOf(await mailTo(next))
    expect((await owner.fetch("/api/v1/items")).status).toBe(200)
    expect(await joinWith(token, "at-the-new-address")).toBe(200)

    expect((await owner.fetch("/api/v1/items")).status).toBe(401)
    expect(await can(ownerEmail, "after-forgetting-it")).toBe(false)
    expect(await signIn(owner, next, "at-the-new-address")).toBe(200)
    expect((await owner.json("/api/v1/session")).user).toEqual({ id: before.id, email: next, role: "admin" })
    expect((await owner.json("/api/v1/items")).items).toMatchObject([{ note: "Mine before and after" }])
  })

  it("a link to an address that's no longer the one on Cloudflare makes nobody the admin", async () => {
    await accountsWith({ ADMIN_EMAIL: "typo@example.com" })
    await forgot("typo@example.com")
    const token = tokenOf(await mailTo("typo@example.com"))
    await accountsWith({ ADMIN_EMAIL: "owner@new.example.com" })
    expect(await joinWith(token)).toBe(400)
    expect(await can("typo@example.com")).toBe(false)
  })

  it("becomes someone who's already here once their email is on Cloudflare and they use a link", async () => {
    await accountsWith({ ADMIN_EMAIL: "pat@example.com" })
    expect(await can("pat@example.com")).toBe(true)
    expect(await listed("pat@example.com")).toMatchObject({ role: "member" })
    await forgot("pat@example.com")
    expect(await resetWith(tokenOf(await mailTo("pat@example.com")), "now-the-admin")).toBe(200)
    expect((await owner.fetch("/api/v1/admin/users")).status).toBe(403)
    await signIn(owner, "pat@example.com", "now-the-admin")
    const admins = (await owner.json("/api/v1/admin/users")).filter(({ role }: { role: string }) => role === "admin")
    expect(admins).toMatchObject([{ email: "pat@example.com" }])
  })

  it("once gone, leaves the place only to the email on Cloudflare", async () => {
    await setLimits(owner, { signup: "open" })
    expect((await owner.send("/api/auth/delete-user", { password: "now-the-admin" })).status).toBe(200)
    expect((await session()).registration).toBe("admin")
    await register("quick@example.com")
    await noMail()
    expect(await can("sam@example.com", "sams-new-password")).toBe(true)
    const back = browser()
    await signUp(back, "pat@example.com")
    expect((await back.json("/api/v1/session")).user.role).toBe("admin")
  })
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
