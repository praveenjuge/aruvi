import { type Role, roleOf } from "@aruvi/api/domain/User"
import { cimd } from "@better-auth/cimd"
import { fetchClientMetadataResource } from "@better-auth/cimd/node"
import { mcp } from "@better-auth/mcp"
import { DEVICE_CODE_GRANT_TYPE, oauthDeviceAuthorization } from "@better-auth/oauth-provider"
import { Libraries } from "@aruvi/core/account/Libraries"
import { Address, type AgentUrls } from "@aruvi/core/Address"
import { Secrets } from "@aruvi/core/Secrets"
import { describeApp } from "@aruvi/core/account/Device"
import { securityNotes } from "@aruvi/core/account/SecurityLog"
import { Email, isEmail } from "@aruvi/core/account/Email"
import { Registration } from "@aruvi/core/account/Registration"
import { betterAuth } from "better-auth"
import { APIError, createAuthEndpoint, createAuthMiddleware } from "better-auth/api"
import { jwt } from "better-auth/plugins/jwt"
import { Context, Effect, Layer, Redacted, Schema } from "effect"
import { SecureRandom } from "effect/crypto"
import { Base64Url } from "effect/encoding"
import { SqlClient } from "effect/sql"
import { type AuthErrorCode, PASSWORD_LENGTH } from "@aruvi/api/AuthErrors"
import { BUILT_IN_CLIENTS } from "@aruvi/api/Authorization"
import { effectSqliteDialect } from "./AuthDatabase.ts"
import { linkEmail, type LinkKind } from "./Emails.ts"
import { clientIpHeader } from "./http/AuthRoutes.ts"

class AuthError extends Schema.TaggedError<AuthError>()("AuthError", {
  cause: Schema.Defect()
}) {}

const DAY = 24 * 60 * 60 * 1000
const LINK_LASTS = 60 * 60 * 1000
/** A phone remembers who it belongs to, so Aruvi's apps stay signed in for this long after they were last used. */
const APP_SESSION_LASTS = 365 * DAY

interface MakeAuthOptions {
  readonly publicUrl: string
  readonly agents: AgentUrls
  readonly secret: string
  readonly sql: SqlClient.SqlClient
  readonly emailWorks: () => Promise<boolean>
  readonly registering: () => Promise<boolean>
  /** Emails someone a link that makes their account, or a new password when they have one. Nothing for an email that can't have one. */
  readonly offerAccount: (email: string, headers: Headers | undefined) => Promise<void>
  readonly offerAdminAccount: (email: string, headers: Headers | undefined) => Promise<void>
  readonly sendReset: (email: string, token: string, headers: Headers | undefined) => Promise<void>
  readonly join: (token: string, password: string) => Promise<boolean>
  readonly passwordChosen: (user: { readonly id: string; readonly email: string }, userAgent: string | null) => Promise<void>
  readonly passwordChanged: (userId: string, userAgent: string | null) => Promise<void>
  readonly leave: (userId: string) => Promise<void>
  readonly sessionEnded: (userId: string) => Promise<void>
  readonly signedIn: (userId: string, userAgent: string | null) => Promise<void>
  readonly failedSignIn: (email: string, userAgent: string | null) => Promise<void>
}

const stringIn = (body: unknown, field: string) => {
  const value = (body as Record<string, unknown> | undefined)?.[field]
  return typeof value === "string" ? value : ""
}

const refuse = (code: AuthErrorCode, message: string, status: "FORBIDDEN" | "BAD_REQUEST" = "FORBIDDEN") => new APIError(status, { code, message })
const needEmail = async (options: MakeAuthOptions) => {
  if (!(await options.emailWorks())) throw refuse("EMAIL_NOT_SET_UP", "Email isn't set up on this Aruvi yet.")
}

/**
 * The only paths of Better Auth's that anyone can reach: what the web app, the CLI, the extension and
 * agents use, and what its discovery documents name. Its own ways to list sessions, change accounts and
 * make OAuth clients stay closed, and so does whatever an upgrade adds.
 */
const openPaths = new Set([
  "/register", "/join", "/sign-in/email", "/sign-out", "/request-password-reset", "/reset-password", "/change-password", "/delete-user",
  "/device", "/device/code", "/device/approve", "/device/deny",
  "/oauth2/authorize", "/oauth2/public-client", "/oauth2/consent", "/oauth2/token", "/oauth2/revoke", "/oauth2/introspect", "/oauth2/userinfo",
  "/oauth2/register", "/oauth2/end-session", "/oauth2/end-session/confirm", "/jwks", "/error"
])
const isOpen = (path: string) => /^(?:\/api\/auth)?\/\.well-known\//.test(path) || (path.startsWith("/api/auth/") && openPaths.has(path.slice("/api/auth".length)))

const inBackground = (work: Promise<unknown>) => void work.catch((error: unknown) => console.error("Work after a sign-in request broke.", error))

/**
 * Creating an account starts with an email, not a password: whoever opens the
 * link in it chooses the password. With Better Auth's own sign-up, someone
 * could register another person's address, and get in with the password they
 * picked as soon as that person confirmed it. Until the link is used nothing
 * is kept but a hash of it.
 */
const registration = (options: MakeAuthOptions) => ({
  id: "aruvi-registration" as const,
  endpoints: {
    register: createAuthEndpoint("/register", { method: "POST" }, async (ctx) => {
      const email = stringIn(ctx.body, "email").trim().toLowerCase()
      if (!isEmail(email)) throw refuse("INVALID_EMAIL", "That doesn't look like an email address.", "BAD_REQUEST")
      await needEmail(options)
      // The same for every email, so it doesn't tell who has an account, nor whose the admin's will be.
      if (!(await options.registering())) throw refuse("REGISTRATION_CLOSED", "Nobody can create an account here right now.")
      inBackground(options.offerAccount(email, ctx.headers))
      return ctx.json({ status: true })
    }),
    join: createAuthEndpoint("/join", { method: "POST" }, async (ctx) => {
      const password = stringIn(ctx.body, "newPassword")
      const { minPasswordLength, maxPasswordLength } = ctx.context.password.config
      if (password.length < minPasswordLength) throw refuse("PASSWORD_TOO_SHORT", "Password too short", "BAD_REQUEST")
      if (password.length > maxPasswordLength) throw refuse("PASSWORD_TOO_LONG", "Password too long", "BAD_REQUEST")
      if (!(await options.join(stringIn(ctx.body, "token"), password))) throw refuse("INVALID_TOKEN", "Invalid token", "BAD_REQUEST")
      return ctx.json({ status: true })
    })
  }
})

const agentScopes = ["openid", "profile", "email", "offline_access"]

const agentPlugins = ({ mcpResource, apiResource }: AgentUrls) => {
  return [
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      loginPage: "/login",
      consentPage: "/consent",
      resource: mcpResource,
      // Some clients send the MCP URL with a trailing slash; treat it as the same resource.
      resources: [apiResource, `${mcpResource}/`],
      clientRegistrationDefaultResources: [mcpResource, `${mcpResource}/`, apiResource],
      scopes: agentScopes,
      accessTokenExpiresIn: 60 * 60,
      // Agents stay signed in until the person disconnects them; each refresh restarts this.
      refreshTokenExpiresIn: 60 * 60 * 24 * 365
    }),
    oauthDeviceAuthorization({ verificationUri: "/device", expiresIn: "15m", interval: "5s" }),
    cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" })
  ]
}

const makeAuth = (options: MakeAuthOptions) => {
  const url = new URL(options.publicUrl)
  return betterAuth({
    appName: "Aruvi",
    baseURL: options.publicUrl,
    basePath: "/api/auth",
    secret: options.secret,
    database: { dialect: effectSqliteDialect(options.sql), type: "sqlite", transaction: true },
    trustedOrigins: [url.origin],
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      requireEmailVerification: true,
      minPasswordLength: PASSWORD_LENGTH.min,
      maxPasswordLength: PASSWORD_LENGTH.max,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: LINK_LASTS / 1000,
      sendResetPassword: ({ user, token }, request) => options.sendReset(user.email, token, request?.headers),
      onPasswordReset: ({ user }, request) => options.passwordChosen(user, request?.headers.get("user-agent") ?? null)
    },
    // Only a hash of a link's token is kept, so whoever reads the database can't use it.
    verification: { storeIdentifier: { default: "plain", overrides: { "reset-password:": "hashed", "join:": "hashed" } } },
    user: {
      additionalFields: {
        role: { type: "string", required: false, defaultValue: "member", input: false }
      },
      // The library goes first, so a deleted account never leaves data behind.
      deleteUser: { enabled: true, beforeDelete: (user) => options.leave(user.id) }
    },
    session: {
      expiresIn: 60 * 60 * 24 * 14,
      updateAge: 60 * 60 * 24
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 10 },
        "/register": { window: 60, max: 5 },
        "/request-password-reset": { window: 60, max: 5 },
        "/join": { window: 60, max: 10 },
        "/reset-password": { window: 60, max: 10 },
        "/change-password": { window: 60, max: 5 },
        "/delete-user": { window: 60, max: 5 },
        "/device/code": { window: 60, max: 10 },
        "/device/approve": { window: 60, max: 10 },
        "/device/deny": { window: 60, max: 10 },
        "/oauth2/consent": { window: 60, max: 10 },
        // Agents poll for the device code every 5 seconds while the person approves it.
        "/oauth2/token": { window: 60, max: 30 }
      }
    },
    advanced: {
      useSecureCookies: url.protocol === "https:",
      ipAddress: { ipAddressHeaders: [clientIpHeader] },
      cookiePrefix: "aruvi",
      // An email that's on its way would otherwise take longer to answer, and tell who has an account.
      backgroundTasks: { handler: inBackground }
    },
    plugins: [registration(options), ...agentPlugins(options.agents)],
    databaseHooks: { session: { delete: { after: ({ userId }) => options.sessionEnded(userId) } } },
    // These hooks run outside Better Auth's own transactions, so they can use
    // the shared connection. Database hooks may run inside them.
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // Better Auth would do without it for a day after signing in.
        if (ctx.path === "/delete-user" && stringIn(ctx.body, "password") === "") throw refuse("INVALID_PASSWORD", "Invalid password", "BAD_REQUEST")
        if (ctx.path !== "/request-password-reset") return
        await needEmail(options)
        inBackground(options.offerAdminAccount(stringIn(ctx.body, "email").toLowerCase(), ctx.headers))
      }),
      after: createAuthMiddleware(async (ctx) => {
        const created = ctx.context.newSession
        if (created != null && ctx.path === "/sign-in/email") {
          await options.signedIn(created.user.id, created.session.userAgent ?? null)
        }
        if (ctx.path === "/change-password" && !(ctx.context.returned instanceof APIError)) {
          const { user } = ctx.context.returned as { readonly user: { readonly id: string } }
          await options.passwordChanged(user.id, ctx.headers?.get("user-agent") ?? null)
        }
        const body: Record<string, unknown> = ctx.body ?? {}
        if (ctx.path === "/sign-in/email" && ctx.context.returned instanceof APIError && typeof body.email === "string") {
          // Waiting for it would take longer for an email that has an account, and tell which do.
          inBackground(options.failedSignIn(body.email, ctx.headers?.get("user-agent") ?? null))
        }
      })
    }
  })
}

export type BetterAuth = ReturnType<typeof makeAuth>

const seedBuiltInClients = async (auth: BetterAuth, { mcpResource, apiResource }: AgentUrls) => {
  const { adapter } = await auth.$context
  const now = new Date()
  const resources = [{ identifier: mcpResource, name: "Aruvi MCP" }, { identifier: apiResource, name: "Aruvi API" }]
  for (const { identifier, name } of resources) {
    const resource = await adapter.findOne({ model: "oauthResource", where: [{ field: "identifier", value: identifier }] })
    if (resource === null) {
      await adapter.create({ model: "oauthResource", data: { identifier, name, disabled: false, createdAt: now, updatedAt: now } })
    }
  }
  for (const { clientId, name } of BUILT_IN_CLIENTS) {
    const existing = await adapter.findOne({ model: "oauthClient", where: [{ field: "clientId", value: clientId }] })
    if (existing === null) {
      await adapter.create({
        model: "oauthClient",
        data: {
          clientId,
          name,
          tokenEndpointAuthMethod: "none",
          applicationType: "native",
          grantTypes: [DEVICE_CODE_GRANT_TYPE, "refresh_token"],
          responseTypes: [],
          redirectUris: [],
          scopes: agentScopes,
          clientCredentialsScopes: [],
          disabled: false,
          skipConsent: true,
          dpopBoundAccessTokens: false,
          createdAt: now,
          updatedAt: now
        }
      })
    }
    for (const { identifier: resourceId } of resources) {
      const link = await adapter.findOne({
        model: "oauthClientResource",
        where: [{ field: "clientId", value: clientId }, { field: "resourceId", value: resourceId }]
      })
      if (link === null) await adapter.create({ model: "oauthClientResource", data: { clientId, resourceId, createdAt: now } })
    }
  }
}

export interface SessionUser {
  readonly sessionId: string
  readonly id: string
  readonly email: string
  readonly role: Role
}

export class Auth extends Context.Service<Auth, {
  readonly auth: BetterAuth
  readonly deleteAccount: (userId: string) => Effect.Effect<void>
  readonly linkFor: (token: string) => Effect.Effect<{ readonly email: string; readonly joining: boolean } | undefined>
  readonly handler: (request: Request) => Effect.Effect<Response>
  readonly sessionUser: (headers: Headers) => Effect.Effect<SessionUser | undefined>
}>()("aruvi/Auth") {
  static readonly layer = Layer.effect(
    Auth,
    Effect.gen(function*() {
      const address = yield* Address
      const sql = yield* SqlClient.SqlClient
      const secrets = yield* Secrets
      const libraries = yield* Libraries
      const services = yield* Effect.context<SqlClient.SqlClient>()
      const run = Effect.runPromiseWith(services)
      const email = yield* Email
      const registration = yield* Registration
      const random = yield* SecureRandom.SecureRandom
      const adapter = Effect.promise(async () => (await auth.$context).internalAdapter)

      // Always at the address they're using, whatever a request says about where to go.
      const sendLink = (to: string, token: string, kind: LinkKind, headers: Headers | undefined) =>
        email.send({ to, ...linkEmail(kind, `${address.publicUrl}/password?token=${token}`, headers?.get("accept-language") ?? "") })
      const makeLink = Effect.fnUntraced(function*(identifier: "join" | "reset-password", value: string) {
        const token = Base64Url.encode(yield* random.randomBytes(24))
        const db = yield* adapter
        yield* Effect.promise(() => db.createVerificationValue({ identifier: `${identifier}:${token}`, value, expiresAt: new Date(Date.now() + LINK_LASTS) }))
        return token
      })
      const forgetLinks = (userId: string, address: string) =>
        sql`DELETE FROM verification WHERE value IN (${userId}, ${address})`.pipe(Effect.asVoid, Effect.orDie)

      const findUser = (address: string) => Effect.flatMap(adapter, (db) => Effect.promise(async () => (await db.findUserByEmail(address))?.user))
      const offerAccount = Effect.fn("Auth.offerAccount")(function*(address: string, headers: Headers | undefined) {
        const user = yield* findUser(address)
        if (user !== undefined) return yield* sendLink(user.email, yield* makeLink("reset-password", user.id), "reset", headers)
        if (yield* registration.allows(address)) yield* sendLink(address, yield* makeLink("join", address), "join", headers)
      })
      const offerAdminAccount = Effect.fnUntraced(function*(address: string, headers: Headers | undefined) {
        if (address === registration.adminEmail && (yield* findUser(address)) === undefined) yield* offerAccount(address, headers)
      })

      const joinLink = Effect.fnUntraced(function*(token: string) {
        const db = yield* adapter
        const link = yield* Effect.promise(() => db.findVerificationValue(`join:${token}`))
        if (link === null || link.expiresAt < new Date()) return undefined
        return (yield* registration.allows(link.value)) ? link.value : undefined
      })
      const linkFor = Effect.fn("Auth.linkFor")(function*(token: string) {
        const joining = yield* joinLink(token)
        if (joining !== undefined) return { email: joining, joining: true }
        const db = yield* adapter
        return yield* Effect.promise(async () => {
          const link = await db.findVerificationValue(`reset-password:${token}`)
          if (link === null || link.expiresAt < new Date()) return undefined
          const user = await db.findUserById(link.value)
          return user === null ? undefined : { email: user.email, joining: false }
        })
      })

      const join = Effect.fn("Auth.join")(function*(token: string, password: string) {
        const address = yield* joinLink(token)
        if (address === undefined || (yield* findUser(address)) !== undefined) return false
        const { internalAdapter: db, password: hasher } = yield* Effect.promise(() => auth.$context)
        const hash = yield* Effect.promise(() => hasher.hash(password))
        yield* forgetLinks("", address)
        const isAdmin = address === registration.adminEmail
        const admin = yield* registration.admin
        if (isAdmin && admin !== undefined) {
          // The owner put another email on Cloudflare and has shown it's theirs, so their account and library move to it.
          yield* forgetLinks(admin.id, admin.email)
          yield* Effect.promise(async () => {
            await db.updateUser(admin.id, { email: address, name: address, emailVerified: true })
            await db.updatePassword(admin.id, hash)
            await db.deleteUserSessions(admin.id)
          })
          return true
        }
        yield* Effect.promise(async () => {
          // Aruvi doesn't ask for a name, but Better Auth's user table needs one. It stays internal.
          const { id } = await db.createUser({ email: address, name: address, emailVerified: true, role: isAdmin ? "admin" : "member" }, { method: "email-password" })
          await db.linkAccount({ userId: id, providerId: "credential", accountId: id, password: hash })
        })
        return true
      })

      const promote = (user: { readonly id: string; readonly email: string }) =>
        user.email !== registration.adminEmail
          ? Effect.void
          : sql`UPDATE user SET role = CASE WHEN id = ${user.id} THEN 'admin' ELSE 'member' END WHERE id = ${user.id} OR role = 'admin'`.pipe(Effect.asVoid, Effect.orDie)

      const auth = makeAuth({
        publicUrl: address.publicUrl,
        agents: address.agents,
        secret: Redacted.value(secrets.installSecret),
        sql,
        emailWorks: () => run(Effect.map(email.state, (state) => state !== "missing")),
        registering: () => run(Effect.map(registration.state, (state) => state !== "closed")),
        offerAccount: (address, headers) => run(Effect.ignore(offerAccount(address, headers))),
        offerAdminAccount: (address, headers) => run(Effect.ignore(offerAdminAccount(address, headers))),
        sendReset: (address, token, headers) => run(Effect.ignore(sendLink(address, token, "reset", headers))),
        join: (token, password) => run(registration.oneAtATime(join(token, password))),
        passwordChosen: (user, userAgent) =>
          run(Effect.all([forgetLinks(user.id, user.email), promote(user), libraries.note(user.id, securityNotes.passwordChosen(userAgent))], { discard: true })),
        passwordChanged: (userId, userAgent) => run(Effect.andThen(forgetLinks(userId, ""), libraries.note(userId, securityNotes.passwordChanged(userAgent)))),
        leave: (userId) => run(libraries.erase(userId)),
        sessionEnded: (userId) => run(libraries.hangUp(userId)),
        signedIn: (userId, userAgent) => run(libraries.note(userId, securityNotes.signedIn(userAgent))),
        failedSignIn: (email, userAgent) => 
          run(sql<{ id: string }>`SELECT id FROM user WHERE email = ${email.toLowerCase()}`.pipe(
            Effect.orDie,
            Effect.flatMap(Effect.forEach(({ id }) => libraries.note(id, securityNotes.failedSignIn(userAgent)), { discard: true }))
          ))
      })
      yield* Effect.tryPromise({ try: () => seedBuiltInClients(auth, address.agents), catch: (cause) => new AuthError({ cause }) })

      const handler = (request: Request) =>
        isOpen(new URL(request.url).pathname) ? Effect.promise(() => auth.handler(request)) : Effect.succeed(new Response("Not Found", { status: 404 }))
      // Better Auth has one length for every session, and only renews those with less than that left.
      const keepAppSignedIn = Effect.fnUntraced(function*({ id, expiresAt, userAgent }: { readonly id: string; readonly expiresAt: Date; readonly userAgent?: string | null | undefined }) {
        const now = Date.now()
        if (describeApp(userAgent) === undefined || expiresAt.getTime() > now + APP_SESSION_LASTS - DAY) return
        const fresh = { expiresAt: new Date(now + APP_SESSION_LASTS).toISOString(), updatedAt: new Date(now).toISOString() }
        yield* sql`UPDATE session SET ${sql.update(fresh)} WHERE id = ${id}`
      })
      const sessionUser = (headers: Headers) =>
        Effect.promise(() => auth.api.getSession({ headers })).pipe(
          Effect.tap((session) => session === null ? Effect.void : keepAppSignedIn(session.session)),
          Effect.map((session): SessionUser | undefined =>
            session === null
              ? undefined
              : {
                sessionId: session.session.id,
                id: session.user.id,
                email: session.user.email,
                role: roleOf(session.user.role)
              }
          ),
          Effect.orElseSucceed(() => undefined)
        )

      const deleteAccount = (userId: string) =>
        Effect.gen(function*() {
          yield* libraries.erase(userId)
          const context = yield* Effect.promise(() => auth.$context)
          yield* Effect.promise(() => context.internalAdapter.deleteUser(userId))
        })

      return Auth.of({ auth, deleteAccount, linkFor, handler, sessionUser })
    })
  )
}
