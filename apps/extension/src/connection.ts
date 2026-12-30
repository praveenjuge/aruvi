import type { EXTENSION_CLIENTS } from "@aruvi/api/Authorization"
import { isFirefox } from "./browser.ts"
import { strings } from "./strings.ts"

type ClientId = (typeof EXTENSION_CLIENTS)[keyof typeof EXTENSION_CLIENTS]["clientId"]
const clientId = (): ClientId => isFirefox() ? "aruvi-extension-firefox" : "aruvi-extension-chromium"

export interface ReturnTab {
  readonly id: number
  readonly windowId: number | null
  readonly url: string
  readonly title: string
}

export interface Disconnected {
  readonly _tag: "Disconnected"
  readonly lastUrl: string | null
  readonly notice?: string
}

export interface Connecting {
  readonly _tag: "Connecting"
  readonly url: string
  readonly userCode: string
  readonly deviceCode: string
  /** Seconds between two questions whether the person approved. */
  readonly interval: number
  readonly expiresAt: number
  readonly approveTabId: number | null
  readonly returnTab: ReturnTab | null
}

export interface Connected {
  readonly _tag: "Connected"
  readonly url: string
  readonly email: string
  readonly accessToken: string
  readonly refreshToken: string | null
  readonly expiresAt: number
}

export type Connection = Disconnected | Connecting | Connected

const key = "connection"

export const getConnection = async (): Promise<Connection> =>
  ((await chrome.storage.local.get(key))[key] as Connection | undefined) ?? { _tag: "Disconnected", lastUrl: null }

export const setConnection = (connection: Connection) => chrome.storage.local.set({ [key]: connection })

export const onConnectionChange = (listener: () => void) =>
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && key in changes) listener()
  })

/**
 * An Aruvi's address as its origin, or `undefined` when it isn't one. The
 * sign-in and saved pages must travel encrypted, so only an Aruvi on this
 * computer may use plain HTTP.
 */
export const parseAddress = (input: string): string | undefined => {
  const address = input.trim()
  const local = /^(?:http:\/\/)?(?:localhost|127\.0\.0\.1)(?=[:/]|$)/i.test(address)
  const url = URL.parse(/^[a-z]+:\/\//i.test(address) ? address : `${local ? "http" : "https"}://${address}`)
  return url !== null && (url.protocol === "https:" || (local && url.protocol === "http:")) ? url.origin : undefined
}

const send = async (url: string, path: string, init: RequestInit) => {
  try {
    return await fetch(url + path, init)
  } catch {
    throw new Error(strings.errors.unreachable(url))
  }
}

interface OAuthError {
  readonly error: string
  readonly error_description?: string
}

const postForm = async <A>(url: string, path: string, fields: Record<string, string>): Promise<A | OAuthError> => {
  const response = await send(url, path, { method: "POST", body: new URLSearchParams({ client_id: clientId(), ...fields }) })
  const answer: unknown = await response.json().catch(() => undefined)
  if (typeof answer !== "object" || answer === null || !("error" in answer || response.ok)) throw new Error(strings.errors.notAruvi(url))
  return answer as A | OAuthError
}

interface DeviceCode {
  readonly device_code: string
  readonly user_code: string
  readonly verification_uri: string
  readonly verification_uri_complete?: string
  readonly expires_in: number
  readonly interval?: number
}

export const requestCode = async (url: string): Promise<DeviceCode> => {
  const answer = await postForm<DeviceCode>(url, "/api/auth/device/code", {
    scope: "openid profile email offline_access",
    resource: `${url}/api/v1`
  })
  if ("error" in answer) throw new Error(answer.error_description ?? strings.errors.refused(answer.error))
  if (!answer.device_code) throw new Error(strings.errors.notAruvi(url))
  return answer
}

interface Tokens {
  readonly access_token: string
  readonly refresh_token?: string
  readonly expires_in?: number
}

const requestTokens = (url: string, fields: Record<string, string>) => postForm<Tokens>(url, "/api/auth/oauth2/token", fields)

export const exchangeCode = ({ url, deviceCode }: Connecting) =>
  requestTokens(url, { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: deviceCode })

const withTokens = (url: string, email: string, tokens: Tokens, refreshToken: string | null): Connected => ({
  _tag: "Connected",
  url,
  email,
  accessToken: tokens.access_token,
  refreshToken: tokens.refresh_token ?? refreshToken,
  expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000
})

export const signIn = async (url: string, tokens: Tokens): Promise<Connected> => {
  const response = await send(url, "/api/v1/session", { headers: { authorization: `Bearer ${tokens.access_token}` } })
  const session = await response.json().catch(() => null) as { readonly user?: { readonly email: string } | null } | null
  return withTokens(url, session?.user?.email ?? "", tokens, null)
}

const signOut = async (url: string): Promise<never> => {
  await setConnection({ _tag: "Disconnected", lastUrl: url, notice: strings.errors.signedOut })
  throw new Error(strings.errors.signedOut)
}

/**
 * The connection with a token that still works. A refresh token works once,
 * so the lock keeps the popup and the background from using the same one.
 */
const current = (): Promise<Connected> =>
  navigator.locks.request("connection", async () => {
    const connection = await getConnection()
    if (connection._tag !== "Connected") throw new Error(strings.errors.notConnected)
    if (connection.expiresAt - 60_000 > Date.now()) return connection
    if (connection.refreshToken === null) return signOut(connection.url)
    const tokens = await requestTokens(connection.url, {
      grant_type: "refresh_token",
      refresh_token: connection.refreshToken,
      resource: `${connection.url}/api/v1`
    })
    if ("error" in tokens) return signOut(connection.url)
    const fresh = withTokens(connection.url, connection.email, tokens, connection.refreshToken)
    await setConnection(fresh)
    return fresh
  })

export const disconnect = async () => {
  const connection = await getConnection()
  if (connection._tag !== "Connected") return
  await setConnection({ _tag: "Disconnected", lastUrl: connection.url })
  if (connection.refreshToken === null) return
  await postForm(connection.url, "/api/auth/oauth2/revoke", { token: connection.refreshToken, token_type_hint: "refresh_token" })
    .catch(() => undefined)
}

/** Calls the connected Aruvi. JSON goes as JSON, and a form as a form. */
export const callApi = async <A>(method: "GET" | "POST" | "PATCH", path: string, body?: object): Promise<A> => {
  const { accessToken, url } = await current()
  const json = body !== undefined && !(body instanceof FormData)
  const response = await send(url, `/api/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${accessToken}`, ...(json ? { "content-type": "application/json" } : {}) },
    ...(body === undefined ? {} : { body: json ? JSON.stringify(body) : body })
  })
  if (response.status === 401) return signOut(url)
  const answer: unknown = await response.json().catch(() => undefined)
  if (response.ok) return answer as A
  const message = (answer as { readonly message?: unknown } | null | undefined)?.message
  throw new Error(typeof message === "string" && message !== "" ? message : strings.errors.unknown)
}
