import { abortAllDurableObjects, runInDurableObject } from "cloudflare:test"
import { env, exports } from "cloudflare:workers"
import type { Mail } from "@aruvi/core/account/Email"
import { vi } from "vitest"
import type { Env } from "../src/index.ts"

/** Everyone's password in the tests. */
export const password = "a-password-for-tests"

/** Someone at one of the library's addresses, keeping the cookies they're given. */
export const visitor = (origin: string, ip = "203.0.113.7") => {
  const cookies = new Map<string, string>()
  const fetch = async (path: string, init: { method?: string; headers?: Record<string, string>; body?: string | FormData | URLSearchParams } = {}) => {
    const headers = new Headers(init.headers)
    if (!headers.has("origin")) headers.set("origin", origin)
    headers.set("cf-connecting-ip", ip)
    if (cookies.size > 0) headers.set("cookie", [...cookies].map((pair) => pair.join("=")).join("; "))
    const response = await exports.default.fetch(new Request(origin + path, { ...init, headers, redirect: "manual" }))
    for (const cookie of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie)!
      cookies.set(name!, value!)
    }
    return response
  }
  const send = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) })
  const json = async (path: string): Promise<any> => (await fetch(path)).json()
  return { fetch, send, json }
}

export const accounts = () => env.ACCOUNTS.getByName("accounts")

/** Every email Aruvi sent, which would have gone through Cloudflare. */
export const inbox: Array<Mail> = []
const EMAIL = { send: async (mail: Mail) => void inbox.push(mail) } as unknown as SendEmail

/** Opens the accounts again with something else filled in on Cloudflare, or an email service that answers differently. */
export const accountsWith = async (standIns: Partial<Env>) => {
  await abortAllDurableObjects()
  await runInDurableObject(accounts(), (object) => {
    Object.defineProperty(object, "env", { value: { ...(object as unknown as { env: Env }).env, EMAIL, ...standIns } })
  })
}

/** Takes the next email to someone out of the inbox, once it's there. */
export const mailTo = (email: string) =>
  vi.waitFor(() => {
    const at = inbox.findIndex(({ to }) => to === email)
    if (at === -1) throw new Error(`No email to ${email}.`)
    return inbox.splice(at, 1)[0]!
  })
export const linkIn = ({ text }: Mail) => /https?:\/\/\S+/.exec(text)![0]
export const tokenOf = (mail: Mail) => new URL(linkIn(mail)).searchParams.get("token")!

/** Makes an account through the link in an email, and signs in. Answers with its id, which is also its library's name. */
export const signUp = async (who: ReturnType<typeof visitor>, email: string) => {
  const asked = await who.send("/api/auth/register", { email })
  if (asked.status !== 200) throw new Error(await asked.text())
  const joined = await who.send("/api/auth/join", { token: tokenOf(await mailTo(email)), newPassword: password })
  if (joined.status !== 200) throw new Error(await joined.text())
  const response = await who.send("/api/auth/sign-in/email", { email, password })
  if (response.status !== 200) throw new Error(await response.text())
  return (await response.json<{ user: { id: string } }>()).user.id
}

/** Makes the first account, which is the admin's. */
export const setUp = async (owner: ReturnType<typeof visitor>, email = "owner@example.com") => {
  await accountsWith({ ADMIN_EMAIL: email })
  return signUp(owner, email)
}

export const setLimits = (admin: ReturnType<typeof visitor>, limits: Record<string, unknown>) =>
  admin.fetch("/api/v1/admin/limits", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(limits) })

/** Someone else registers, while the admin has that on for a moment. */
export const join = async (admin: ReturnType<typeof visitor>, guest: ReturnType<typeof visitor>, email: string) => {
  const { signup } = await admin.json("/api/v1/admin/limits")
  await setLimits(admin, { signup: "open" })
  const id = await signUp(guest, email)
  await setLimits(admin, { signup })
  return id
}

/** Opens a library again with stand-ins for some of what Cloudflare gives it. */
export const reopenWith = async (userId: string, standIns: Partial<Env>) => {
  await abortAllDurableObjects()
  await runInDurableObject(env.LIBRARIES.getByName(userId), (library) => {
    Object.defineProperty(library, "env", { value: { ...(library as unknown as { env: Env }).env, ...standIns } })
  })
}
