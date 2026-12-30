import { cimd } from "@better-auth/cimd"
import { fetchClientMetadataResource } from "@better-auth/cimd/node"
import { mcp } from "@better-auth/mcp"
import { DEVICE_CODE_GRANT_TYPE, oauthDeviceAuthorization } from "@better-auth/oauth-provider"
import { Libraries } from "@aruvi/core/account/Libraries"
import { Address, type AgentUrls } from "@aruvi/core/Address"
import { Secrets } from "@aruvi/core/Secrets"
import { securityNotes } from "@aruvi/core/account/SecurityLog"
import { OpenSignup } from "@aruvi/core/account/OpenSignup"
import { firstRun, SetupPassword } from "@aruvi/core/account/SetupPassword"
import { type AuthContext, betterAuth } from "better-auth"
import { APIError, createAuthMiddleware } from "better-auth/api"
import { jwt } from "better-auth/plugins/jwt"
import { twoFactor } from "better-auth/plugins/two-factor"
import { Context, Duration, Effect, Layer, Redacted, Schema } from "effect"
import { SecureRandom } from "effect/crypto"
import { Base64Url } from "effect/encoding"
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
  /** True until the first account exists. */
  readonly firstRun: () => Promise<boolean>
  readonly setup: "password" | "missing"
  readonly checkSetupPassword: (password: string) => Promise<boolean>
  /** The hash of the setup password that last became the owner's. */
  readonly usedSetupPassword: () => Promise<string | undefined>
  readonly admin: () => Promise<{ readonly id: string; readonly email: string } | undefined>
  /** Notes that the owner's password is now the one from Cloudflare, which can't take it over again, and turns off their links. */
  readonly ownerBack: (userId: string, userAgent: string | null) => Promise<void>
  /** Turns off a person's other links once one is used, and notes it in their activity log. */
  readonly passwordChosen: (userId: string, userAgent: string | null) => Promise<void>
  /** Holds a place for someone who signs up by themselves, if the admin lets anyone join, and lets go of it once the sign-up is done. */
  readonly claimPlace: () => Promise<boolean>
  readonly settlePlace: () => Promise<void>
  /** Turns off a person's links once they've changed their password, and notes it in their activity log. */
  readonly passwordChanged: (userId: string, userAgent: string | null) => Promise<void>
  /** Makes the earliest account the admin when no admin exists yet. The first of all has the setup password, which is now used. */
  readonly ensureAdmin: (newUserId: string | undefined) => Promise<void>
  /** Erases a person's library before they delete their account. */
  readonly leave: (userId: string) => Promise<void>
  /** Closes a person's open tabs' connections, once one of their sessions is over. */
  readonly sessionEnded: (userId: string) => Promise<void>
  /** Notes a sign-in, or a wrong password, in the person's activity log. */
  readonly signedIn: (userId: string, userAgent: string | null) => Promise<void>
  readonly failedSignIn: (email: string, userAgent: string | null) => Promise<void>
}

/** The ways a person starts a browser session. */
const signInPaths = new Set([
  "/sign-in/email",
  "/sign-up/email",
  "/two-factor/verify-totp",
  "/two-factor/verify-backup-code"
])

const stringIn = (body: unknown, field: string) => {
  const value = (body as Record<string, unknown> | undefined)?.[field]
  return typeof value === "string" ? value : ""
}

/**
 * Lets the owner back in: a new setup password on Cloudflare becomes their
 * password when they first sign in with it. Whoever can change it there already
 * controls this Aruvi. It works once, so a password they later choose in Aruvi
 * is the only one, and the one they deployed with doesn't open anything.
 */
const takeSetupPassword = async (options: MakeAuthOptions, { internalAdapter, password: hasher }: AuthContext, body: unknown, userAgent: string | null) => {
  const password = stringIn(body, "password")
  if (!(await options.checkSetupPassword(password))) return
  const used = await options.usedSetupPassword()
  if (used !== undefined && await hasher.verify({ hash: used, password })) return
  const admin = await options.admin()
  if (admin === undefined) return
  if (stringIn(body, "email").toLowerCase() !== admin.email) {
    // Only the owner gets to read this. They may have mistyped their email when they set Aruvi up.
    throw new APIError("FORBIDDEN", { message: `That's the new password from Cloudflare. Your email here is ${admin.email}.` })
  }
  await internalAdapter.updatePassword(admin.id, await hasher.hash(password))
  await internalAdapter.deleteUserSessions(admin.id)
  await options.ownerBack(admin.id, userAgent)
}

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
      autoSignIn: true,
      revokeSessionsOnPasswordReset: true,
      onPasswordReset: ({ user }, request) => options.passwordChosen(user.id, request?.headers.get("user-agent") ?? null)
    },
    // Only a hash of a personal link's token is kept, so it shows once, when the admin makes it.
    verification: { storeIdentifier: { default: "plain", overrides: { "reset-password": "hashed" } } },
    user: {
      additionalFields: {
        role: { type: "string", required: false, defaultValue: "member", input: false }
      },
      // The library goes first, so a deleted account never leaves data behind.
      deleteUser: { enabled: true, beforeDelete: (user) => options.leave(user.id) }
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
        "/reset-password": { window: 60, max: 10 },
        "/change-password": { window: 60, max: 5 },
        "/delete-user": { window: 60, max: 5 },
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
      // Two-step sign-in with an authenticator app's codes, and backup codes for a lost phone.
      twoFactor({ issuer: "Aruvi", backupCodeOptions: { amount: 10 } }),
      ...agentPlugins(options.agents)
    ],
    // Runs after the session is gone, however it ended: signing out, a new password or a deleted account.
    databaseHooks: { session: { delete: { after: ({ userId }) => options.sessionEnded(userId) } } },
    // These hooks run outside Better Auth's own transactions, so they can use
    // the shared connection. Database hooks may run inside them.
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-in/email") return takeSetupPassword(options, ctx.context, ctx.body, ctx.headers?.get("user-agent") ?? null)
        if (ctx.path !== "/sign-up/email") return
        const refuse = (message: string) => new APIError("FORBIDDEN", { message })
        if (await options.firstRun()) {
          // The first account becomes the admin, so it has to be the owner's.
          if (options.setup === "missing") throw refuse("This Aruvi needs a password from you first. Add SETUP_PASSWORD to its Worker on Cloudflare.")
          if (!(await options.checkSetupPassword(stringIn(ctx.body, "password")))) throw refuse("That isn't the password you chose on Cloudflare.")
        } else if (!(await options.claimPlace())) {
          throw refuse("Only people the admin added can join here.")
        }
        // Aruvi doesn't ask for a name, but Better Auth's user table needs one.
        // It stays internal: everywhere a person is shown, Aruvi uses their email.
        const body: Record<string, unknown> = ctx.body ?? {}
        return { context: { body: { ...body, name: typeof body.email === "string" ? body.email : "" } } }
      }),
      // The first account on an install becomes its admin, and every sign-in shows in the activity log.
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-up/email") {
          await options.ensureAdmin(ctx.context.newSession?.user.id)
          await options.settlePlace()
        }
        const created = ctx.context.newSession
        // With two-step sign-in, a password alone doesn't sign in; the code does. A code
        // checked while signed in, to turn two-step sign-in on, isn't a sign-in either.
        const waitingForCode = ctx.path === "/sign-in/email" && created?.user.twoFactorEnabled === true
        const settingUp = ctx.path.startsWith("/two-factor/") && !/(?:^|;\s*)(?:__Secure-)?aruvi\.two_factor=/.test(ctx.headers?.get("cookie") ?? "")
        if (created != null && signInPaths.has(ctx.path) && !waitingForCode && !settingUp) {
          await options.signedIn(created.user.id, created.session.userAgent ?? null)
        }
        if (ctx.path === "/change-password" && !(ctx.context.returned instanceof APIError)) {
          const { user } = ctx.context.returned as { readonly user: { readonly id: string } }
          await options.passwordChanged(user.id, ctx.headers?.get("user-agent") ?? null)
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
  /** Makes an account that's someone's once they choose a password. Nothing when that email already has one. */
  readonly addPerson: (email: string) => Effect.Effect<string | undefined>
  /** Makes the token for a personal link, which lets someone choose their password, once. Their earlier links stop working. */
  readonly createLink: (userId: string, lasts: Duration.Input) => Effect.Effect<{ readonly token: string; readonly expiresAt: number }>
  /** Whose password a personal link's token chooses, while it works. */
  readonly linkFor: (token: string) => Effect.Effect<string | undefined>
  readonly handler: (request: Request) => Effect.Effect<Response>
  /** Resolves the signed-in user from session cookies, if any. */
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
      const places = yield* OpenSignup
      const setup = yield* SetupPassword
      const random = yield* SecureRandom.SecureRandom

      const addPerson = Effect.fn("Auth.addPerson")(function*(email: string) {
        const { internalAdapter } = yield* Effect.promise(() => auth.$context)
        if ((yield* Effect.promise(() => internalAdapter.findUserByEmail(email))) !== null) return undefined
        return (yield* Effect.promise(() => internalAdapter.createUser({ email, name: email, emailVerified: false }, { method: "email-password" }))).id
      })
      // A personal link is Better Auth's reset link, found by whose it is. Its
      // two-step sign-in keeps the same kind of row, so only hashed ones go.
      const forgetLinks = (userId: string) =>
        sql`DELETE FROM verification WHERE value = ${userId} AND identifier NOT LIKE '2fa-%'`.pipe(Effect.asVoid, Effect.orDie)
      const createLink = Effect.fn("Auth.createLink")(function*(userId: string, lasts: Duration.Input) {
        yield* forgetLinks(userId)
        const token = Base64Url.encode(yield* random.randomBytes(24))
        const { internalAdapter } = yield* Effect.promise(() => auth.$context)
        const expiresAt = Date.now() + Duration.toMillis(lasts)
        yield* Effect.promise(() => internalAdapter.createVerificationValue({ identifier: `reset-password:${token}`, value: userId, expiresAt: new Date(expiresAt) }))
        return { token, expiresAt }
      })
      const linkFor = (token: string) =>
        Effect.promise(async () => {
          const { internalAdapter } = await auth.$context
          const link = await internalAdapter.findVerificationValue(`reset-password:${token}`)
          if (link === null || link.expiresAt < new Date()) return undefined
          return (await internalAdapter.findUserById(link.value))?.email
        })
      const admin = sql<{ id: string; email: string }>`SELECT id, email FROM user WHERE role = 'admin' ORDER BY createdAt, id LIMIT 1`.pipe(
        Effect.map(([row]) => row),
        Effect.orDie
      )

      const auth = makeAuth({
        publicUrl: address.publicUrl,
        agents: address.agents,
        secret: Redacted.value(secrets.installSecret),
        sql,
        firstRun: () => run(firstRun),
        setup: setup.state,
        checkSetupPassword: (password) => run(setup.check(password)),
        usedSetupPassword: () => run(setup.used),
        admin: () => run(admin),
        ownerBack: (userId, userAgent) =>
          run(Effect.all([setup.markUsed(userId), forgetLinks(userId), libraries.note(userId, securityNotes.passwordFromCloudflare(userAgent))], { discard: true })),
        passwordChosen: (userId, userAgent) => run(Effect.andThen(forgetLinks(userId), libraries.note(userId, securityNotes.passwordChosen(userAgent)))),
        passwordChanged: (userId, userAgent) => run(Effect.andThen(forgetLinks(userId), libraries.note(userId, securityNotes.passwordChanged(userAgent)))),
        claimPlace: () => run(places.claim),
        settlePlace: () => run(places.settle),
        ensureAdmin: (newUserId) =>
          run(sql<{ id: string }>`
            UPDATE user SET role = 'admin'
            WHERE id = (SELECT user.id FROM user JOIN account ON account.userId = user.id ORDER BY user.createdAt, user.id LIMIT 1)
              AND NOT EXISTS (SELECT 1 FROM user WHERE role = 'admin')
            RETURNING id
          `.pipe(
            Effect.orDie,
            Effect.flatMap(([made]) => made !== undefined && made.id === newUserId ? setup.markUsed(made.id) : Effect.void)
          )),
        leave: (userId) =>
          run(Effect.andThen(
            libraries.erase(userId),
            // Without an admin, the people they added but who haven't joined can't any more.
            sql`
              DELETE FROM user WHERE id NOT IN (SELECT userId FROM account)
                AND EXISTS (SELECT 1 FROM user WHERE id = ${userId} AND role = 'admin')
            `.pipe(Effect.asVoid, Effect.orDie)
          )),
        sessionEnded: (userId) => run(libraries.hangUp(userId)),
        signedIn: (userId, userAgent) => run(libraries.note(userId, securityNotes.signedIn(userAgent))),
        failedSignIn: (email, userAgent) => 
          run(sql<{ id: string }>`SELECT user.id FROM user JOIN account ON account.userId = user.id WHERE email = ${email.toLowerCase()}`.pipe(
            Effect.orDie,
            Effect.flatMap(Effect.forEach(({ id }) => libraries.note(id, securityNotes.failedSignIn(userAgent)), { discard: true }))
          ))
      })
      yield* Effect.tryPromise({ try: () => seedBuiltInClients(auth, address.agents), catch: (cause) => new AuthError({ cause }) })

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
          yield* libraries.erase(userId)
          const context = yield* Effect.promise(() => auth.$context)
          yield* Effect.promise(() => context.internalAdapter.deleteUser(userId))
        })

      return Auth.of({ auth, deleteAccount, addPerson, createLink, linkFor, handler, sessionUser })
    })
  )
}
