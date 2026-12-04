import { cimd } from "@better-auth/cimd"
import { fetchClientMetadataResource } from "@better-auth/cimd/node"
import { mcp } from "@better-auth/mcp"
import { DEVICE_CODE_GRANT_TYPE, oauthDeviceAuthorization } from "@better-auth/oauth-provider"
import { passkey } from "@better-auth/passkey"
import { deleteLibrary } from "@aruvi/core/account/DeleteLibrary"
import { AppConfig } from "@aruvi/core/AppConfig"
import { FileStorage } from "@aruvi/core/files/FileStorage"
import { loadInstallSecret } from "@aruvi/core/Secrets"
import { InstanceSettings } from "@aruvi/core/InstanceSettings"
import { betterAuth } from "better-auth"
import { APIError, createAuthMiddleware } from "better-auth/api"
import { getMigrations } from "better-auth/db/migration"
import { jwt } from "better-auth/plugins/jwt"
import { Context, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { effectSqliteDialect } from "./AuthDatabase.ts"
import { clientIpHeader } from "./http/AuthRoutes.ts"

export class AuthError extends Schema.TaggedError<AuthError>()("AuthError", {
  cause: Schema.Defect()
}) {}

export interface MakeAuthOptions {
  readonly publicUrl: string
  readonly secret: string
  readonly sql: SqlClient.SqlClient
  /** Whether a new account may be created right now. True on a fresh install. */
  readonly canSignUp: () => Promise<boolean>
  /** Makes the earliest account the admin when no admin exists yet. */
  readonly ensureAdmin: () => Promise<void>
  /** Erases a person's library before their account is deleted. */
  readonly deleteLibrary: (userId: string) => Promise<void>
}

/** The public client scripts and the CLI sign in with, through the device flow. */
export const CLI_CLIENT_ID = "aruvi-cli"

/** OAuth needs HTTPS, or a loopback address while developing. */
export const agentsEnabled = (publicUrl: string) => {
  const url = new URL(publicUrl)
  return url.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
}

const agentPlugins = (publicUrl: string) => {
  const mcpResource = `${publicUrl}/mcp`
  const apiResource = `${publicUrl}/api/v1`
  return [
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      loginPage: "/login",
      consentPage: "/consent",
      resource: mcpResource,
      // Some clients send the MCP URL with a trailing slash; treat it as the same resource.
      resources: [apiResource, `${mcpResource}/`],
      clientRegistrationDefaultResources: [mcpResource, `${mcpResource}/`, apiResource],
      scopes: ["openid", "profile", "email", "offline_access"],
      accessTokenExpiresIn: 60 * 60,
      // Agents stay signed in until the person disconnects them; each refresh restarts this.
      refreshTokenExpiresIn: 60 * 60 * 24 * 365
    }),
    oauthDeviceAuthorization({ verificationUri: "/device", expiresIn: "15m", interval: "5s" }),
    cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" })
  ]
}

export const makeAuth = (options: MakeAuthOptions) => {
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
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 10 },
        "/sign-up/email": { window: 60, max: 5 }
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
      ...(agentsEnabled(options.publicUrl) ? agentPlugins(options.publicUrl) : [])
    ],
    // These hooks run outside Better Auth's own transactions, so they can use
    // the shared connection. Database hooks would run inside them.
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-up/email") return
        if (!(await options.canSignUp())) {
          throw new APIError("FORBIDDEN", { message: "Sign-ups are turned off on this Aruvi." })
        }
      }),
      // The first account on an install becomes its admin.
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-up/email") await options.ensureAdmin()
      })
    }
  })
}

export type BetterAuth = ReturnType<typeof makeAuth>

/**
 * Creates the built-in public client that scripts use with the device flow,
 * linked to both the MCP and REST resources. Safe to run on every start.
 */
const seedCliClient = async (auth: BetterAuth, publicUrl: string) => {
  const { adapter } = await auth.$context
  const now = new Date()
  for (const identifier of [`${publicUrl}/mcp`, `${publicUrl}/api/v1`]) {
    const resource = await adapter.findOne({ model: "oauthResource", where: [{ field: "identifier", value: identifier }] })
    if (resource === null) {
      await adapter.create({
        model: "oauthResource",
        data: { identifier, name: identifier.endsWith("/mcp") ? "Aruvi MCP" : "Aruvi API", disabled: false, createdAt: now, updatedAt: now }
      })
    }
  }
  const existing = await adapter.findOne({ model: "oauthClient", where: [{ field: "clientId", value: CLI_CLIENT_ID }] })
  if (existing === null) {
    await adapter.create({
      model: "oauthClient",
      data: {
        clientId: CLI_CLIENT_ID,
        name: "Aruvi CLI",
        tokenEndpointAuthMethod: "none",
        applicationType: "native",
        grantTypes: [DEVICE_CODE_GRANT_TYPE, "refresh_token"],
        responseTypes: [],
        redirectUris: [],
        scopes: ["openid", "profile", "email", "offline_access"],
        clientCredentialsScopes: [],
        disabled: false,
        skipConsent: true,
        dpopBoundAccessTokens: false,
        createdAt: now,
        updatedAt: now
      }
    })
  }
  for (const resourceId of [`${publicUrl}/mcp`, `${publicUrl}/api/v1`]) {
    const link = await adapter.findOne({
      model: "oauthClientResource",
      where: [{ field: "clientId", value: CLI_CLIENT_ID }, { field: "resourceId", value: resourceId }]
    })
    if (link === null) await adapter.create({ model: "oauthClientResource", data: { clientId: CLI_CLIENT_ID, resourceId, createdAt: now } })
  }
}

export interface SessionUser {
  readonly id: string
  readonly email: string
  readonly name: string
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
      const storage = yield* FileStorage
      const userCount = sql<{ n: number }>`SELECT COUNT(*) AS n FROM user`.pipe(
        Effect.map(([row]) => row?.n ?? 0),
        Effect.orDie
      )
      const auth = makeAuth({
        publicUrl: config.publicUrl,
        secret: loadInstallSecret(config.dataDir),
        sql,
        canSignUp: () =>
          Effect.runPromise(Effect.flatMap(userCount, (n) => n === 0 ? Effect.succeed(true) : settings.signupOpen)),
        ensureAdmin: () =>
          Effect.runPromise(sql`
            UPDATE user SET role = 'admin'
            WHERE id = (SELECT id FROM user ORDER BY createdAt, id LIMIT 1)
              AND NOT EXISTS (SELECT 1 FROM user WHERE role = 'admin')
          `.pipe(Effect.asVoid, Effect.orDie)),
        deleteLibrary: (userId) =>
          Effect.runPromise(deleteLibrary(userId).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.provideService(FileStorage, storage),
            Effect.orDie
          ))
      })
      yield* Effect.tryPromise({
        try: async () => {
          const { runMigrations } = await getMigrations(auth.options)
          await runMigrations()
        },
        catch: (cause) => new AuthError({ cause })
      })

      if (agentsEnabled(config.publicUrl)) {
        yield* Effect.tryPromise({ try: () => seedCliClient(auth, config.publicUrl), catch: (cause) => new AuthError({ cause }) })
      }

      const handler = (request: Request) => Effect.promise(() => auth.handler(request))
      const sessionUser = (headers: Headers) =>
        Effect.promise(() => auth.api.getSession({ headers })).pipe(
          Effect.map((session): SessionUser | undefined =>
            session === null
              ? undefined
              : {
                id: session.user.id,
                email: session.user.email,
                name: session.user.name,
                role: session.user.role === "admin" ? "admin" : "member"
              }
          ),
          Effect.orElseSucceed(() => undefined)
        )

      const deleteAccount = (userId: string) =>
        Effect.gen(function*() {
          yield* deleteLibrary(userId).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.provideService(FileStorage, storage))
          const context = yield* Effect.promise(() => auth.$context)
          yield* Effect.promise(() => context.internalAdapter.deleteUser(userId))
        }).pipe(Effect.orDie)

      return Auth.of({ auth, deleteAccount, handler, sessionUser })
    })
  )
}
