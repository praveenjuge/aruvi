import { passkey } from "@better-auth/passkey"
import { AppConfig } from "@aruvi/core/AppConfig"
import { InstanceSettings } from "@aruvi/core/InstanceSettings"
import { betterAuth } from "better-auth"
import { APIError, createAuthMiddleware } from "better-auth/api"
import { getMigrations } from "better-auth/db/migration"
import { Context, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { effectSqliteDialect } from "./AuthDatabase.ts"
import { clientIpHeader } from "./http/AuthRoutes.ts"
import * as NodeCrypto from "node:crypto"
import * as NodeFs from "node:fs"
import * as NodePath from "node:path"

export class AuthError extends Schema.TaggedError<AuthError>()("AuthError", {
  cause: Schema.Defect()
}) {}

/**
 * Reads the auth secret from the data directory, or writes a new one on the
 * first run, so an install needs no environment variables.
 */
const loadSecret = (dataDir: string) => {
  const path = NodePath.join(dataDir, "auth-secret")
  if (NodeFs.existsSync(path)) return NodeFs.readFileSync(path, "utf8").trim()
  NodeFs.mkdirSync(dataDir, { recursive: true })
  const secret = NodeCrypto.randomBytes(48).toString("base64url")
  NodeFs.writeFileSync(path, secret, { mode: 0o600 })
  return secret
}

export interface MakeAuthOptions {
  readonly publicUrl: string
  readonly secret: string
  readonly sql: SqlClient.SqlClient
  /** Whether a new account may be created right now. True on a fresh install. */
  readonly canSignUp: () => Promise<boolean>
  /** Makes the earliest account the admin when no admin exists yet. */
  readonly ensureAdmin: () => Promise<void>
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
      deleteUser: { enabled: true }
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
    plugins: [
      passkey({
        rpID: url.hostname,
        rpName: "Aruvi",
        origin: url.origin
      })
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

export interface SessionUser {
  readonly id: string
  readonly email: string
  readonly name: string
  readonly role: "admin" | "member"
}

export class Auth extends Context.Service<Auth, {
  readonly auth: BetterAuth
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
      const userCount = sql<{ n: number }>`SELECT COUNT(*) AS n FROM user`.pipe(
        Effect.map(([row]) => row?.n ?? 0),
        Effect.orDie
      )
      const auth = makeAuth({
        publicUrl: config.publicUrl,
        secret: loadSecret(config.dataDir),
        sql,
        canSignUp: () =>
          Effect.runPromise(Effect.flatMap(userCount, (n) => n === 0 ? Effect.succeed(true) : settings.signupOpen)),
        ensureAdmin: () =>
          Effect.runPromise(sql`
            UPDATE user SET role = 'admin'
            WHERE id = (SELECT id FROM user ORDER BY createdAt, id LIMIT 1)
              AND NOT EXISTS (SELECT 1 FROM user WHERE role = 'admin')
          `.pipe(Effect.asVoid, Effect.orDie))
      })
      yield* Effect.tryPromise({
        try: async () => {
          const { runMigrations } = await getMigrations(auth.options)
          await runMigrations()
        },
        catch: (cause) => new AuthError({ cause })
      })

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

      return Auth.of({ auth, handler, sessionUser })
    })
  )
}
