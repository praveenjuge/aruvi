import { cimd } from "@better-auth/cimd"
import { fetchClientMetadataResource } from "@better-auth/cimd/node"
import { mcp } from "@better-auth/mcp"
import { DEVICE_CODE_GRANT_TYPE, oauthDeviceAuthorization } from "@better-auth/oauth-provider"
import { passkey } from "@better-auth/passkey"
import { deleteLibrary } from "@aruvi/core/account/DeleteLibrary"
import { type AgentUrls, AppConfig } from "@aruvi/core/AppConfig"
import { FileStorage } from "@aruvi/core/files/FileStorage"
import { Secrets } from "@aruvi/core/Secrets"
import { SecurityLog } from "@aruvi/core/account/SecurityLog"
import { InstanceSettings } from "@aruvi/core/InstanceSettings"
import { Invites } from "@aruvi/core/account/Invites"
import { betterAuth } from "better-auth"
import { APIError, createAuthMiddleware } from "better-auth/api"
import { getMigrations } from "better-auth/db/migration"
import { jwt } from "better-auth/plugins/jwt"
import { twoFactor } from "better-auth/plugins/two-factor"
import { Context, Effect, Layer, Redacted, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { BUILT_IN_CLIENTS } from "@aruvi/api/Authorization"
import { effectSqliteDialect } from "./AuthDatabase.ts"
import { clientIpHeader } from "./http/AuthRoutes.ts"

class AuthError extends Schema.TaggedError<AuthError>()("AuthError", {
  cause: Schema.Defect()
}) {}

interface MakeAuthOptions {
  readonly publicUrl: string
  readonly agents: AgentUrls
  readonly secret: string
  readonly sql: SqlClient.SqlClient
  /** Whether a new account may be created right now. True on a fresh install. */
  readonly canSignUp: () => Promise<boolean>
  /** Holds an invite link for a sign-up, and settles it once the sign-up is done. */
  readonly claimInvite: (token: string) => Promise<boolean>
  readonly settleInvite: (token: string, userId: string | undefined) => Promise<void>
  /** Makes the earliest account the admin when no admin exists yet. */
  readonly ensureAdmin: () => Promise<void>
  /** Erases a person's library before their account is deleted. */
  readonly deleteLibrary: (userId: string) => Promise<void>
  /** Notes a sign-in, or a wrong password, in the person's activity log. */
  readonly signedIn: (userId: string, userAgent: string | null) => Promise<void>
  readonly failedSignIn: (email: string, userAgent: string | null) => Promise<void>
}

/** The ways a person starts a browser session. */
const signInPaths = new Set([
  "/sign-in/email",
  "/sign-up/email",
  "/passkey/verify-authentication",
  "/two-factor/verify-totp",
  "/two-factor/verify-backup-code"
])

/** The header the sign-up page sends an invite link's token in. */
export const INVITE_HEADER = "x-aruvi-invite"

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
      minPasswordLength: 10,
      maxPasswordLength: 256,
      autoSignIn: true
    },
    user: {
      additionalFields: {
        role: { type: "string", required: false, defaultValue: "member", input: false }
      },
      // The library goes first, so a deleted account never leaves data behind.
      deleteUser: { enabled: true, beforeDelete: (user) => options.deleteLibrary(user.id) }
    },
    // Two weeks, renewed each day the person uses Aruvi, so only an unused session runs out.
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
        "/sign-up/email": { window: 60, max: 5 },
        "/change-password": { window: 60, max: 5 },
        "/delete-user": { window: 60, max: 5 },
        "/passkey/generate-authenticate-options": { window: 60, max: 20 },
        "/passkey/verify-authentication": { window: 60, max: 10 },
        // Agents poll for the device code every 5 seconds while the person approves it.
        "/device/code": { window: 60, max: 10 },
        "/device/token": { window: 60, max: 30 },
        "/device/approve": { window: 60, max: 10 },
        "/device/deny": { window: 60, max: 10 },
        "/oauth2/consent": { window: 60, max: 10 },
        "/oauth2/token": { window: 60, max: 30 }
      }
    },
    advanced: {
      useSecureCookies: url.protocol === "https:",
      ipAddress: { ipAddressHeaders: [clientIpHeader] },
      cookiePrefix: "aruvi"
    },
    // Session JWTs aren't used; JWTs are only OAuth access tokens for agents.
    disabledPaths: ["/token"],
    plugins: [
      passkey({
        rpID: url.hostname,
        rpName: "Aruvi",
        origin: url.origin
      }),
      // Two-step sign-in with an authenticator app's codes, and backup codes for a lost phone.
      // A passkey already proves two things, so it skips the code.
      twoFactor({ issuer: "Aruvi", backupCodeOptions: { amount: 10 } }),
      ...(options.agents.enabled ? agentPlugins(options.agents) : [])
    ],
    // These hooks run outside Better Auth's own transactions, so they can use
    // the shared connection. Database hooks would run inside them.
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-up/email") return
        // An invite link works once, whether or not sign-ups are open.
        const invite = ctx.headers?.get(INVITE_HEADER) ?? ""
        const invited = invite !== "" && await options.claimInvite(invite)
        if (!invited && !(await options.canSignUp())) {
          throw new APIError("FORBIDDEN", {
            message: invite === "" ? "Sign-ups are turned off on this Aruvi." : "This invite link has been used or has expired. Ask for a new one."
          })
        }
        // Aruvi doesn't ask for a name, but Better Auth's user table needs one.
        // It stays internal: everywhere a person is shown, Aruvi uses their email.
        const body: Record<string, unknown> = ctx.body ?? {}
        return { context: { body: { ...body, name: typeof body.email === "string" ? body.email : "" } } }
      }),
      // The first account on an install becomes its admin, and every sign-in shows in the activity log.
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-up/email") {
          await options.ensureAdmin()
          const invite = ctx.headers?.get(INVITE_HEADER) ?? ""
          if (invite !== "") await options.settleInvite(invite, ctx.context.newSession?.user.id)
        }
        const created = ctx.context.newSession
        // With two-step sign-in, a password alone doesn't sign in; the code does. A code
        // checked while signed in, to turn two-step sign-in on, isn't a sign-in either.
        const waitingForCode = ctx.path === "/sign-in/email" && created?.user.twoFactorEnabled === true
        const settingUp = ctx.path.startsWith("/two-factor/") && !/(?:^|;\s*)(?:__Secure-)?aruvi\.two_factor=/.test(ctx.headers?.get("cookie") ?? "")
        if (created != null && signInPaths.has(ctx.path) && !waitingForCode && !settingUp) {
          await options.signedIn(created.user.id, created.session.userAgent ?? null)
        }
        const body: Record<string, unknown> = ctx.body ?? {}
        if (ctx.path === "/sign-in/email" && ctx.context.returned instanceof APIError && typeof body.email === "string") {
          await options.failedSignIn(body.email, ctx.headers?.get("user-agent") ?? null)
        }
      })
    }
  })
}

export type BetterAuth = ReturnType<typeof makeAuth>

/**
 * Creates the built-in public clients that the CLI, scripts and the browser
 * extension use with the device flow, linked to both the MCP and REST
 * resources. Safe to run on every start.
 */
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
  /** The browser session this cookie belongs to. */
  readonly sessionId: string
  readonly id: string
  readonly email: string
  readonly role: "admin" | "member"
}

export class Auth extends Context.Service<Auth, {
  readonly auth: BetterAuth
  /** Deletes an account and its library, for an admin removing someone. */
  readonly deleteAccount: (userId: string) => Effect.Effect<void>
  readonly handler: (request: Request) => Effect.Effect<Response>
  /** Resolves the signed-in user from session cookies, if any. */
  readonly sessionUser: (headers: Headers) => Effect.Effect<SessionUser | undefined>
}>()("aruvi/Auth") {
  static readonly layer = Layer.effect(
    Auth,
    Effect.gen(function*() {
      const config = yield* AppConfig
      const settings = yield* InstanceSettings
      const sql = yield* SqlClient.SqlClient
      const secrets = yield* Secrets
      const log = yield* SecurityLog
      const services = yield* Effect.context<SqlClient.SqlClient | FileStorage>()
      const run = Effect.runPromiseWith(services)
      const invites = yield* Invites
      const auth = makeAuth({
        publicUrl: config.publicUrl,
        agents: config.agents,
        secret: Redacted.value(secrets.installSecret),
        sql,
        canSignUp: () => run(settings.signupOpen),
        claimInvite: (token) => run(invites.claim(token)),
        settleInvite: (token, userId) => run(invites.settle(token, userId)),
        ensureAdmin: () =>
          run(sql`
            UPDATE user SET role = 'admin'
            WHERE id = (SELECT id FROM user ORDER BY createdAt, id LIMIT 1)
              AND NOT EXISTS (SELECT 1 FROM user WHERE role = 'admin')
          `.pipe(Effect.asVoid, Effect.orDie)),
        deleteLibrary: (userId) =>
          run(deleteLibrary(userId).pipe(Effect.orDie)),
        signedIn: (userId, userAgent) => run(log.signedIn(userId, userAgent)),
        failedSignIn: (email, userAgent) => run(log.failedSignIn(email, userAgent))
      })
      yield* Effect.tryPromise({
        try: async () => {
          const { runMigrations } = await getMigrations(auth.options)
          await runMigrations()
        },
        catch: (cause) => new AuthError({ cause })
      })

      if (config.agents.enabled) {
        yield* Effect.tryPromise({ try: () => seedBuiltInClients(auth, config.agents), catch: (cause) => new AuthError({ cause }) })
      }

      const handler = (request: Request) => Effect.promise(() => auth.handler(request))
      const sessionUser = (headers: Headers) =>
        Effect.promise(() => auth.api.getSession({ headers })).pipe(
          Effect.map((session): SessionUser | undefined =>
            session === null
              ? undefined
              : {
                sessionId: session.session.id,
                id: session.user.id,
                email: session.user.email,
                role: session.user.role === "admin" ? "admin" : "member"
              }
          ),
          Effect.orElseSucceed(() => undefined)
        )

      const deleteAccount = (userId: string) =>
        Effect.gen(function*() {
          yield* deleteLibrary(userId).pipe(Effect.provideContext(services))
          const context = yield* Effect.promise(() => auth.$context)
          yield* Effect.promise(() => context.internalAdapter.deleteUser(userId))
        }).pipe(Effect.orDie)

      return Auth.of({ auth, deleteAccount, handler, sessionUser })
    })
  )
}
