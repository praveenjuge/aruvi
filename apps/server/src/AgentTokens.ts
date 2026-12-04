import { AppConfig } from "@aruvi/core/AppConfig"
import { decodeRows } from "@aruvi/core/Database"
import type { Actor, User } from "@aruvi/core/domain/User"
import { Clock, Context, Effect, Layer, Ref, Schema } from "effect"
import { SecureRandom, Signature } from "effect/crypto"
import { Jwks, Jwt } from "effect/jose"
import { SqlClient } from "effect/sql"
import { Auth } from "./Auth.ts"
import { clientIpHeader } from "./http/AuthRoutes.ts"

export class TokenRejected extends Schema.TaggedError<TokenRejected>()("TokenRejected", {
  message: Schema.String,
  /** RFC 6750 error code for the challenge, absent when no token was sent. */
  error: Schema.optional(Schema.Literals(["invalid_token", "invalid_request"]))
}) {}

export interface AgentIdentity {
  readonly user: User
  readonly actor: Extract<Actor, { _tag: "Agent" }>
}

const Claims = Schema.Struct({ azp: Schema.String, scope: Schema.optional(Schema.String) })

const algorithms = ["EdDSA", "ES256", "ES384", "PS256", "RS256"] as const

/** The table Better Auth's OAuth provider keeps its clients in. */
export const clientTable = "oauthClient"

const decodeTokenUsers = decodeRows(Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  name: Schema.String,
  role: Schema.NullOr(Schema.String),
  revoked_at: Schema.NullOr(Schema.Finite),
  client_name: Schema.NullOr(Schema.String)
}))

/**
 * Checks OAuth access tokens from agents against Better Auth's signing keys,
 * and says which person and which agent a request comes from.
 */
export class AgentTokens extends Context.Service<AgentTokens, {
  /** Whether agents can connect: OAuth needs HTTPS, or localhost while developing. */
  readonly enabled: boolean
  readonly mcpResource: string
  readonly apiResource: string
  /** The `WWW-Authenticate` value that points a client at the sign-in flow. */
  readonly challenge: (error?: string) => string
  readonly authenticate: (authorization: string | undefined) => Effect.Effect<AgentIdentity, TokenRejected>
  /** Stops a client's tokens for a user at once, and records when. */
  readonly revoke: (userId: string, clientId: string) => Effect.Effect<void>
}>()("aruvi/AgentTokens") {
  static readonly layer = Layer.effect(
    AgentTokens,
    Effect.gen(function*() {
      const config = yield* AppConfig
      const { auth } = yield* Auth
      const sql = yield* SqlClient.SqlClient
      const issuer = `${config.publicUrl}/api/auth`
      const mcpResource = `${config.publicUrl}/mcp`
      const apiResource = `${config.publicUrl}/api/v1`
      const metadataUrl = `${config.publicUrl}/.well-known/oauth-protected-resource/mcp`
      const url = new URL(config.publicUrl)
      const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      const enabled = url.protocol === "https:" || loopback

      // The signing keys are created on first use, so an empty set is normal on a new install.
      const loadKeys = Effect.promise(async () => {
        // An internal request, so it names loopback as its address for Better Auth's rate limiter.
        const response = await auth.handler(new Request(`${issuer}/jwks`, { headers: { [clientIpHeader]: "127.0.0.1" } }))
        const body = response.ok ? await response.json().catch(() => undefined) as Jwks.KeySet | undefined : undefined
        return body?.keys !== undefined ? body : { keys: [] }
      }).pipe(Effect.flatMap(Jwks.makeLocal))
      const keys = yield* Ref.make(yield* loadKeys)
      const crypto = Signature.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto))

      const verify = (token: string) =>
        Effect.gen(function*() {
          const jwks = yield* Ref.get(keys)
          return yield* Jwt.verifyWithKeySet(Claims, token, {
            issuer,
            audience: [mcpResource, `${mcpResource}/`, apiResource],
            typ: "at+jwt",
            requiredClaims: ["sub", "exp", "iat"],
            algorithms,
            clockTolerance: "30 seconds"
          }).pipe(Effect.provideService(Jwks.Jwks, jwks))
        }).pipe(Effect.provide(crypto))

      const lastUse = new Map<string, number>()

      const authenticate = (authorization: string | undefined) =>
        Effect.gen(function*() {
          const match = /^Bearer\s+([A-Za-z0-9._~+/-]+=*)$/i.exec(authorization?.trim() ?? "")
          if (match === null) return yield* new TokenRejected({ message: "Sign in to continue." })
          const token = match[1]!
          if (token.length > 8192) return yield* new TokenRejected({ message: "That token is too long.", error: "invalid_token" })
          const verified = yield* verify(token).pipe(
            // A key Aruvi doesn't know yet means the signing keys rotated: reload once.
            Effect.catch(() => Effect.flatMap(loadKeys, (fresh) => Ref.set(keys, fresh)).pipe(Effect.andThen(verify(token)))),
            Effect.mapError(() => new TokenRejected({ message: "That token isn't valid any more.", error: "invalid_token" }))
          )
          const userId = verified.registeredClaims.sub!
          const clientId = verified.claims.azp
          const issuedAt = verified.registeredClaims.iat! * 1000
          const [row] = yield* sql`
            SELECT u.id, u.email, u.name, u.role, a.revoked_at,
              (SELECT c.name FROM ${sql(clientTable)} c WHERE c.clientId = ${clientId}) AS client_name
            FROM user u LEFT JOIN agent_access a ON a.user_id = u.id AND a.client_id = ${clientId}
            WHERE u.id = ${userId}
          `.pipe(Effect.orDie, Effect.flatMap(decodeTokenUsers))
          if (row === undefined) return yield* new TokenRejected({ message: "That account no longer exists.", error: "invalid_token" })
          if (row.revoked_at !== null && row.revoked_at >= issuedAt) {
            return yield* new TokenRejected({ message: "This agent was disconnected.", error: "invalid_token" })
          }
          const key = `${userId}\u0000${clientId}`
          const now = yield* Clock.currentTimeMillis
          if ((lastUse.get(key) ?? 0) < now - 60_000) {
            lastUse.set(key, now)
            yield* sql`
              INSERT INTO agent_access (user_id, client_id, last_used_at) VALUES (${userId}, ${clientId}, ${now})
              ON CONFLICT (user_id, client_id) DO UPDATE SET last_used_at = excluded.last_used_at
            `.pipe(Effect.orDie)
          }
          return {
            user: { id: row.id, email: row.email, name: row.name, role: row.role === "admin" ? "admin" : "member" },
            actor: { _tag: "Agent", clientId, clientName: row.client_name ?? clientId, source: "mcp" }
          } satisfies AgentIdentity
        })

      const revoke = (userId: string, clientId: string) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          sql`
            INSERT INTO agent_access (user_id, client_id, revoked_at) VALUES (${userId}, ${clientId}, ${now})
            ON CONFLICT (user_id, client_id) DO UPDATE SET revoked_at = excluded.revoked_at
          `).pipe(Effect.asVoid, Effect.orDie)

      const challenge = (error?: string) =>
        `Bearer resource_metadata="${metadataUrl}"${error === undefined ? "" : `, error="${error}"`}`

      return AgentTokens.of({ enabled, mcpResource, apiResource, challenge, authenticate, revoke })
    })
  )
}
