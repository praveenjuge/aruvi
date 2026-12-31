import type { AuthErrorCode } from "@aruvi/api/AuthErrors"
import { Context, Effect, Layer, Redacted, Schema } from "effect"
import { strings } from "../strings.ts"

type Json = Readonly<Record<string, unknown>>

/**
 * The part of the page's address that Better Auth signed when an agent asked to
 * connect. Going back with each request, it lets a sign-in carry on to that agent.
 */
const signedQuery = () => {
  const params = new URLSearchParams(location.search)
  const names = new Set(params.getAll("ba_param"))
  if (!params.has("sig") || names.size === 0) return undefined
  return new URLSearchParams([...params].filter(([name]) => name === "sig" || name === "ba_param" || names.has(name))).toString()
}

const words = {
  INVALID_EMAIL_OR_PASSWORD: "wrongSignIn",
  INVALID_EMAIL: "emailInvalid",
  INVALID_TOKEN: "linkUsed",
  REGISTRATION_CLOSED: "registrationClosed",
  EMAIL_NOT_SET_UP: "emailMissing",
  INVALID_PASSWORD: "wrongPassword",
  PASSWORD_TOO_LONG: "passwordTooLong",
  PASSWORD_TOO_SHORT: "passwordTooShort"
} as const satisfies Record<AuthErrorCode, keyof typeof strings.auth>

class AuthFailed extends Schema.TaggedError<AuthFailed>()("AuthFailed", {
  message: Schema.String,
  code: Schema.optionalKey(Schema.Literals(Object.keys(words) as Array<AuthErrorCode>))
}) {}

const isKnown = (code: unknown): code is keyof typeof words => typeof code === "string" && Object.hasOwn(words, code)

/** Never the server's own words, which are always English. */
const failed = (status: number, code: unknown) =>
  isKnown(code)
    ? new AuthFailed({ message: strings.auth[words[code]], code })
    : new AuthFailed({ message: status === 429 ? strings.auth.tooManyTries : strings.auth.genericError })

/** Goes where the answer says. Only to a site or an app, never to something that runs here. */
const follow = (url: unknown) => {
  if (typeof url !== "string") return
  const address = URL.parse(url, location.href)
  if (address !== null && !["javascript:", "data:", "vbscript:", "blob:"].includes(address.protocol)) location.href = address.href
}

/**
 * Asks Better Auth. When it continues an OAuth sign-in, the answer says to
 * redirect and this follows it, so callers mustn't navigate.
 */
const send = (method: "GET" | "POST", path: string, body?: Json, headers?: Record<string, string>) =>
  Effect.tryPromise({
    try: async () => {
      const oauthQuery = signedQuery()
      const response = await fetch(`/api/auth${path}`, {
        method,
        headers: { ...headers, ...(method === "POST" ? { "content-type": "application/json" } : {}) },
        ...(method === "POST" ? { body: JSON.stringify({ ...body, ...(oauthQuery === undefined ? {} : { oauth_query: oauthQuery }) }) } : {})
      })
      return { ok: response.ok, status: response.status, data: await response.json().catch(() => null) as Json | null }
    },
    catch: () => new AuthFailed({ message: strings.auth.genericError })
  }).pipe(
    Effect.filterOrFail(({ ok }) => ok, ({ status, data }) => failed(status, data?.["code"])),
    Effect.map(({ data }) => {
      const redirecting = data?.["redirect"] === true
      if (redirecting) follow(data["url"])
      return { data, redirecting }
    })
  )

const post = (path: string, body: Json = {}, headers?: Record<string, string>) => send("POST", path, body, headers)
const get = (path: string, query: Record<string, string>) => send("GET", `${path}?${new URLSearchParams(query)}`)

const auth = {
  signIn: ({ email, password }: { email: string; password: Redacted.Redacted<string> }) =>
    post("/sign-in/email", { email, password: Redacted.value(password) }),
  register: (email: string) => post("/register", { email }),
  forgotPassword: (email: string) => post("/request-password-reset", { email }),
  choosePassword: ({ token, joining, password }: { token: string; joining: boolean; password: Redacted.Redacted<string> }) =>
    post(joining ? "/join" : "/reset-password", { token, newPassword: Redacted.value(password) }),
  /** Chooses a new password with the old one. Every other browser is signed out; this one stays. */
  changePassword: ({ current, next }: { current: Redacted.Redacted<string>; next: Redacted.Redacted<string> }) =>
    post("/change-password", { currentPassword: Redacted.value(current), newPassword: Redacted.value(next), revokeOtherSessions: true }),
  consent: (accept: boolean) => post("/oauth2/consent", { accept }),
  publicClient: (clientId: string) =>
    Effect.map(get("/oauth2/public-client", { client_id: clientId }), ({ data }) =>
      data as { client_id: string; client_name?: string; client_uri?: string; logo_uri?: string } | null),
  lookupDevice: (userCode: string) =>
    Effect.map(get("/device", { user_code: userCode }), ({ data }) =>
      data as { user_code: string; status: string; client_id?: string; scope?: string } | null),
  approveDevice: (userCode: string) => post("/device/approve", { userCode }),
  denyDevice: (userCode: string) => post("/device/deny", { userCode }),
  deleteAccount: (password: Redacted.Redacted<string>) => post("/delete-user", { password: Redacted.value(password) })
}

export class AuthClient extends Context.Service<AuthClient, typeof auth>()("aruvi/web/AuthClient") {
  static readonly layer = Layer.succeed(AuthClient, auth)
}
