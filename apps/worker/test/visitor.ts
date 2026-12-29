import { exports } from "cloudflare:workers"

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
