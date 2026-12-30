import { Context, Effect, Layer, Redacted, Schema } from "effect"
import { strings } from "../strings.ts"

class AuthFailed extends Schema.TaggedError<AuthFailed>()("AuthFailed", {
  message: Schema.String
}) {}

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

const messageOf = ({ message, error_description }: Json) =>
  typeof message === "string" ? message : typeof error_description === "string" ? error_description : strings.auth.genericError

/** Goes where the answer says. Only to a site or an app, never to something that runs here. */
const follow = (url: unknown) => {
  if (typeof url !== "string") return
  const { href, protocol } = new URL(url, location.href)
  if (!["javascript:", "data:", "vbscript:", "blob:"].includes(protocol)) location.href = href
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
      return { ok: response.ok, data: await response.json().catch(() => null) as Json | null }
    },
    catch: () => new AuthFailed({ message: strings.auth.genericError })
  }).pipe(
    Effect.filterOrFail(({ ok }) => ok, ({ data }) => new AuthFailed({ message: messageOf(data ?? {}) })),
    Effect.map(({ data }) => {
      const redirecting = data?.["redirect"] === true
      if (redirecting) follow(data["url"])
      return { data, redirecting }
    })
  )

const post = (path: string, body: Json = {}, headers?: Record<string, string>) => send("POST", path, body, headers)
const get = (path: string, query: Record<string, string>) => send("GET", `${path}?${new URLSearchParams(query)}`)

const auth = {
  // Passwords stay redacted until they're handed to Better Auth.
  // With two-step sign-in on, the password alone answers `needsCode` and no session yet.
  signIn: ({ email, password }: { email: string; password: Redacted.Redacted<string> }) =>
    post("/sign-in/email", { email, password: Redacted.value(password) }).pipe(
      Effect.map((result) => ({ ...result, needsCode: result.data?.["twoFactorRedirect"] === true }))
    ),
  // Aruvi doesn't ask for a name; the server fills in Better Auth's required one.
  signUp: ({ email, password, invite, setupPassword }: {
    email: string
    password: Redacted.Redacted<string>
    invite: string | null
    /** Proves the first account is the owner's. */
    setupPassword: Redacted.Redacted<string> | null
  }) =>
    post(
      "/sign-up/email",
      { name: "", email, password: Redacted.value(password), ...(setupPassword === null ? {} : { setupPassword: Redacted.value(setupPassword) }) },
      invite === null ? undefined : { "x-aruvi-invite": invite }
    ),
  /** Chooses a new password with a reset link's token. */
  resetPassword: ({ token, password }: { token: string; password: Redacted.Redacted<string> }) =>
    post("/reset-password", { token, newPassword: Redacted.value(password) }),
  /** Chooses a new password with the old one. Every other browser is signed out; this one stays. */
  changePassword: ({ current, next }: { current: Redacted.Redacted<string>; next: Redacted.Redacted<string> }) =>
    post("/change-password", { currentPassword: Redacted.value(current), newPassword: Redacted.value(next), revokeOtherSessions: true }),
  /** The setup password answers with a token to reset the owner's own password. */
  resetOwner: (setupPassword: Redacted.Redacted<string>) =>
    Effect.map(post("/reset-owner", { setupPassword: Redacted.value(setupPassword) }), ({ data }) => (data as { token: string }).token),
  /** The second step of signing in: a 6-digit code from the app, or a backup code. */
  verifyCode: (code: string) => {
    const clean = code.replace(/\s/g, "")
    return post(/^\d{6}$/.test(clean) ? "/two-factor/verify-totp" : "/two-factor/verify-backup-code", { code: clean })
  },
  /** Whether this account asks for a code after the password. */
  hasTwoStep: Effect.map(get("/get-session", { disableCookieCache: "true" }), ({ data }) =>
    (data?.["user"] as { twoFactorEnabled?: boolean | null } | undefined)?.twoFactorEnabled === true),
  /** Starts two-step sign-in: the app's secret and backup codes. It's on once a code from the app is checked. */
  enableTwoStep: (password: Redacted.Redacted<string>) =>
    Effect.map(post("/two-factor/enable", { password: Redacted.value(password) }), ({ data }) => data as { totpURI: string; backupCodes: Array<string> }),
  confirmTwoStep: (code: string) => post("/two-factor/verify-totp", { code: code.replace(/\s/g, "") }),
  disableTwoStep: (password: Redacted.Redacted<string>) => post("/two-factor/disable", { password: Redacted.value(password) }),
  newBackupCodes: (password: Redacted.Redacted<string>) =>
    Effect.map(post("/two-factor/generate-backup-codes", { password: Redacted.value(password) }), ({ data }) => (data as { backupCodes: Array<string> }).backupCodes),
  /** Accepts or denies an OAuth client's request. The response redirects back to the agent. */
  consent: (accept: boolean) => post("/oauth2/consent", { accept }),
  publicClient: (clientId: string) =>
    Effect.map(get("/oauth2/public-client", { client_id: clientId }), ({ data }) =>
      data as { client_id: string; client_name?: string; client_uri?: string; logo_uri?: string } | null),
  /** Claims a device code for the signed-in person and returns what it asks for. */
  lookupDevice: (userCode: string) =>
    Effect.map(get("/device", { user_code: userCode }), ({ data }) =>
      data as { user_code: string; status: string; client_id?: string; scope?: string } | null),
  approveDevice: (userCode: string) => post("/device/approve", { userCode }),
  denyDevice: (userCode: string) => post("/device/deny", { userCode }),
  /** Deletes the account and its whole library after checking the password. */
  deleteAccount: (password: Redacted.Redacted<string>) => post("/delete-user", { password: Redacted.value(password) })
}

/** The few requests Aruvi makes to Better Auth's own endpoints, each as an Effect. */
export class AuthClient extends Context.Service<AuthClient, typeof auth>()("aruvi/web/AuthClient") {
  static readonly layer = Layer.succeed(AuthClient, auth)
}
