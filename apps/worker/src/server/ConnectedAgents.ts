import type { ConnectedAgent } from "@aruvi/api/AccountApi"
import { Libraries } from "@aruvi/core/account/Libraries"
import { decodeRows } from "@aruvi/core/Database"
import { Context, DateTime, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { AgentTokens } from "./AgentTokens.ts"
import { BUILT_IN_CLIENTS } from "@aruvi/api/Authorization"

const builtIn = new Set(BUILT_IN_CLIENTS.map(({ clientId }) => clientId))

const hostOf = (clientId: string, uri: string | null) => {
  for (const candidate of [clientId, uri]) {
    if (candidate === null) continue
    try {
      const url = new URL(candidate)
      if (url.protocol === "https:" || url.protocol === "http:") return url.host
    } catch {
      // Not a URL.
    }
  }
  return null
}

const decodeAgentRows = decodeRows(Schema.Struct({
  client_id: Schema.String,
  name: Schema.NullOr(Schema.String),
  uri: Schema.NullOr(Schema.String),
  icon: Schema.NullOr(Schema.String),
  connected_at: Schema.NullOr(Schema.Union([Schema.String, Schema.Finite])),
  last_used_at: Schema.NullOr(Schema.Finite),
  access: Schema.NullOr(Schema.Literals(["read", "write"]))
}))

const toMs = (value: string | number | null) => value === null ? null : DateTime.toEpochMillis(DateTime.makeUnsafe(value))

export class ConnectedAgents extends Context.Service<ConnectedAgents, {
  readonly list: (userId: string) => Effect.Effect<ReadonlyArray<ConnectedAgent>>
  readonly disconnect: (userId: string, clientId: string) => Effect.Effect<boolean>
  readonly setAccess: (userId: string, clientId: string, access: "read" | "write") => Effect.Effect<boolean>
}>()("aruvi/ConnectedAgents") {
  static readonly layer = Layer.effect(
    ConnectedAgents,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const tokens = yield* AgentTokens
      const libraries = yield* Libraries

      const list = (userId: string) =>
        Effect.flatMap(DateTime.now, (now) => sql`
          WITH grants AS (
            SELECT clientId AS client_id, createdAt AS created_at FROM oauthConsent WHERE userId = ${userId}
            UNION ALL
            SELECT clientId, createdAt FROM oauthRefreshToken
              WHERE userId = ${userId} AND revoked IS NULL AND expiresAt > ${DateTime.formatIso(now)}
          ),
          used AS (
            SELECT client_id, last_used_at FROM agent_access
            WHERE user_id = ${userId} AND last_used_at IS NOT NULL AND (revoked_at IS NULL OR last_used_at > revoked_at)
          ),
          ids AS (SELECT client_id FROM grants UNION SELECT client_id FROM used)
          SELECT ids.client_id, c.name, c.uri, c.icon,
            (SELECT MIN(created_at) FROM grants g WHERE g.client_id = ids.client_id) AS connected_at,
            (SELECT last_used_at FROM used u WHERE u.client_id = ids.client_id) AS last_used_at,
            (SELECT access FROM agent_access a WHERE a.user_id = ${userId} AND a.client_id = ids.client_id) AS access
          FROM ids LEFT JOIN oauthClient c ON c.clientId = ids.client_id
          ORDER BY last_used_at DESC
        `).pipe(
          Effect.flatMap(decodeAgentRows),
          Effect.map((rows) =>
            rows.map((row): ConnectedAgent => ({
              clientId: row.client_id,
              name: row.name ?? hostOf(row.client_id, row.uri) ?? row.client_id,
              host: builtIn.has(row.client_id) ? null : hostOf(row.client_id, row.uri),
              icon: row.icon,
              connectedAt: toMs(row.connected_at),
              lastUsedAt: row.last_used_at,
              access: row.access ?? "write"
            }))
          ),
          Effect.orDie
        )

      const disconnect = (userId: string, clientId: string) =>
        Effect.gen(function*() {
          const known = (yield* list(userId)).some((agent) => agent.clientId === clientId)
          if (!known) return false
          yield* Effect.gen(function*() {
            yield* sql`DELETE FROM oauthAccessToken WHERE clientId = ${clientId} AND userId = ${userId}`
            yield* sql`DELETE FROM oauthRefreshToken WHERE clientId = ${clientId} AND userId = ${userId}`
            yield* sql`DELETE FROM oauthConsent WHERE clientId = ${clientId} AND userId = ${userId}`
            yield* sql`DELETE FROM deviceCode WHERE oauthClientId = ${clientId} AND userId = ${userId}`
            // A code it was given and hasn't used yet would let it back in.
            yield* sql`
              DELETE FROM verification WHERE CASE WHEN json_valid(value) THEN json_extract(value, '$.type') = 'authorization_code'
                AND json_extract(value, '$.query.client_id') = ${clientId} AND json_extract(value, '$.userId') = ${userId} END
            `
          }).pipe(sql.withTransaction, Effect.orDie)
          yield* tokens.revoke(userId, clientId)
          yield* libraries.hangUp(userId)
          return true
        })

      const setAccess = (userId: string, clientId: string, access: "read" | "write") =>
        Effect.gen(function*() {
          const known = (yield* list(userId)).some((agent) => agent.clientId === clientId)
          if (!known) return false
          yield* tokens.setAccess(userId, clientId, access)
          yield* libraries.hangUp(userId)
          return true
        })

      return ConnectedAgents.of({ list, disconnect, setAccess })
    })
  )
}
