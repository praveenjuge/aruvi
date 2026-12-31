import { runInDurableObject } from "cloudflare:test"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { accounts, accountsWith, inbox, linkIn, mailTo, password, setLimits, signUp, staysQuiet, tokenOf, visitor } from "./visitor.ts"

const origin = "https://aruvi.someone.workers.dev"
let people = 0
/** A browser at an address of its own, so tests don't use up each other's tries. */
const browser = () => visitor(origin, `198.51.100.${++people}`)
type Browser = ReturnType<typeof browser>

const ownerEmail = "owner@example.com"
const owner = browser()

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
  await staysQuiet(300)
  expect(inbox).toEqual([])
}
const later = (minutes: number) => vi.spyOn(Date, "now").mockReturnValue(Date.now() + minutes * 60_000)

describe("before the admin has an account", () => {
  beforeAll(async () => { await session() })

  it("nobody can get an email while the addresses aren't filled in, and the pages say so", async () => {
    const cases = [
      [{ ADMIN_EMAIL: "", EMAIL_FROM: "" }, { admin: "missing", from: "missing" }],
      [{ ADMIN_EMAIL: ownerEmail, EMAIL_FROM: "" }, { admin: "ready", from: "missing" }],
      [{ ADMIN_EMAIL: ownerEmail, EMAIL_FROM: "example.com" }, { admin: "ready", from: "invalid" }],
      [{ ADMIN_EMAIL: "owner@example", EMAIL_FROM: "aruvi@mail.example.com" }, { admin: "invalid", from: "ready" }]
    ] as const
    for (const [standIns, addresses] of cases) {
      await accountsWith(standIns)
      expect(await session()).toEqual({ api: 1, user: null, registration: "admin", email: "missing", addresses, linkFor: null })
      for (const ask of [register, forgot]) expect((await ask(ownerEmail)).status).toBe(403)
    }
    await noMail()
  })

  it("only the admin's email gets one, and nothing tells which that is", async () => {
    await accountsWith({ ADMIN_EMAIL: " \"Owner@Example.com\" ", EMAIL_FROM: "Our links <aruvi@mail.example.com>" })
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
  }, 30_000)
})

describe("Aruvi's own apps", () => {
  const app = { "user-agent": "Aruvi/0.5.0 (iPhone; iOS 27.1)" }
  const days = async (device: string) => {
    const [row] = await runInDurableObject(accounts(), (_, state) =>
      state.storage.sql.exec("SELECT expiresAt FROM session WHERE userAgent LIKE ? ORDER BY createdAt DESC", `${device}%`).toArray())
    return Math.round((new Date(row!.expiresAt as string).getTime() - Date.now()) / 86_400_000)
  }

  it("stay signed in for a year after they were last used, and browsers for two weeks", async () => {
    const phone = browser()
    const laptop = browser()
    const firefox = { "user-agent": "Mozilla/5.0 (Macintosh) Firefox/150.0" }
    for (const [who, headers] of [[phone, app], [laptop, firefox]] as const) {
      expect((await who.send("/api/auth/sign-in/email", { email: ownerEmail, password }, headers)).status).toBe(200)
      expect((await who.fetch("/api/v1/items", { headers })).status).toBe(200)
    }
    expect([await days("Aruvi/"), await days("Mozilla/")]).toEqual([365, 14])

    const almostOver = new Date(Date.now() + 40 * 86_400_000).toISOString()
    await runInDurableObject(accounts(), (_, state) => void state.storage.sql.exec("UPDATE session SET expiresAt = ? WHERE userAgent LIKE 'Aruvi/%'", almostOver))
    // The accounts are asked about once a minute, and only they can renew it.
    const now = Date.now
    const later = vi.spyOn(Date, "now").mockImplementation(() => now() + 61_000)
    await phone.fetch("/api/v1/items", { headers: app })
    later.mockRestore()
    expect(await days("Aruvi/")).toBe(365)

    const devices = (await phone.json("/api/v1/account/sessions")).map(({ device }: { device: string }) => device)
    expect(devices[0]).toBe("Aruvi for iPhone")
  })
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

    expect((await register(email, browser(), { password: "a stranger's password", newPassword: "a stranger's password", callbackURL: "/", role: "admin" })).status).toBe(200)
    const strangers = tokenOf(await mailTo(email))
    expect(await can(email, "a stranger's password")).toBe(false)
    expect(await listed(email)).toBeUndefined()

    expect((await register(` ${email.toUpperCase()} `)).status).toBe(200)
    const token = tokenOf(await mailTo(email))
    expect((await session(token)).linkFor).toEqual({ email, joining: true })
    expect(await joinWith(token, "short")).toBe(400)
    expect((await Promise.all([joinWith(token, "sams-password-1"), joinWith(token, "sams-password-2")])).toSorted((a, b) => a - b)).toEqual([200, 400])
    expect(await listed(email)).toMatchObject({ role: "member" })
    expect((await Promise.all(["sams-password-1", "sams-password-2"].map((secret) => can(email, secret)))).filter(Boolean)).toHaveLength(1)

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
  it("can't touch anyone's password, and whoever has one still gets in while emails don't go out", async () => {
    await accountsWith({ ADMIN_EMAIL: ownerEmail, EMAIL: { send: async () => { throw Object.assign(new Error("No."), { code: "E_RECIPIENT_PLAN_RESTRICTED" }) } } as unknown as SendEmail })
    const { id } = await listed("sam@example.com")
    expect((await owner.send(`/api/v1/admin/users/${id}/password`, {})).status).toBe(404)
    expect((await forgot("sam@example.com")).status).toBe(200)
    await vi.waitFor(async () => expect((await session()).email).toBe("refused"))
    for (const email of [ownerEmail, "sam@example.com"]) expect(await can(email)).toBe(true)
  })

  it("moves to another email on Cloudflare with their library, only once a link there is used", async () => {
    await signIn(owner, ownerEmail, password)
    expect((await owner.send("/api/v1/items/notes", { note: "Mine before and after" })).status).toBe(200)
    await setLimits(owner, { signup: "closed" })
    const next = "owner@new.example.com"
    await accountsWith({ ADMIN_EMAIL: next })
    const before = await listed(ownerEmail)
    expect(before.role).toBe("admin")
    expect(await can(ownerEmail)).toBe(true)

    expect(await answer(forgot(next))).toEqual(await answer(forgot("nobody@example.com")))
    const token = tokenOf(await mailTo(next))
    expect((await owner.fetch("/api/v1/items")).status).toBe(200)
    expect(await joinWith(token, "at-the-new-address")).toBe(200)

    expect((await owner.fetch("/api/v1/items")).status).toBe(401)
    expect(await can(ownerEmail)).toBe(false)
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
    expect(await can("sam@example.com")).toBe(true)
    const back = browser()
    await signUp(back, "pat@example.com")
    expect((await back.json("/api/v1/session")).user.role).toBe("admin")
  })
})
