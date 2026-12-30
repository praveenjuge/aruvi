import { abortAllDurableObjects, runInDurableObject } from "cloudflare:test"
import { env, exports } from "cloudflare:workers"
import type { Env } from "../src/index.ts"

export const password = "test-password-123"
export const setupPassword = "test-setup-password"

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

/** Makes the first account, which is the owner's. Answers with its id, which is also its library's name. */
export const setUp = async (owner: ReturnType<typeof visitor>, email = "owner@example.com") => {
  const response = await owner.send("/api/auth/sign-up/email", { email, password, setupPassword })
  if (response.status !== 200) throw new Error(await response.text())
  return (await response.json<{ user: { id: string } }>()).user.id
}

/** Adds someone with an invite from the owner. */
export const invite = async (owner: ReturnType<typeof visitor>, guest: ReturnType<typeof visitor>, email: string) => {
  const { url } = await (await owner.send("/api/v1/admin/invites", {})).json<{ url: string }>()
  const response = await guest.send("/api/auth/sign-up/email", { email, password }, { "x-aruvi-invite": new URL(url).searchParams.get("invite")! })
  if (response.status !== 200) throw new Error(await response.text())
  return (await response.json<{ user: { id: string } }>()).user.id
}

/** Opens a library again with stand-ins for some of what Cloudflare gives it. */
export const reopenWith = async (userId: string, standIns: Partial<Env>) => {
  await abortAllDurableObjects()
  await runInDurableObject(env.LIBRARIES.getByName(userId), (library) => {
    Object.defineProperty(library, "env", { value: { ...(library as unknown as { env: Env }).env, ...standIns } })
  })
}
