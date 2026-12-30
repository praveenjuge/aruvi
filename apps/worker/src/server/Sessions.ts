import type { ActiveSession } from "@aruvi/api/AccountApi"
import { describeDevice } from "@aruvi/core/account/Device"
import { Libraries } from "@aruvi/core/account/Libraries"
import { decodeRows } from "@aruvi/core/Database"
import { Context, DateTime, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"

const decodeSessionRows = decodeRows(Schema.Struct({
  id: Schema.String,
  ip_address: Schema.NullOr(Schema.String),
  user_agent: Schema.NullOr(Schema.String),
  created_at: Schema.String,
  updated_at: Schema.String
}))

const toMs = (iso: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(iso))

/**
 * The browsers and apps signed in to an account, from Better Auth's session
 * table. Signing one out deletes its session, so its cookie stops working at once.
 */
export class Sessions extends Context.Service<Sessions, {
  readonly list: (userId: string, currentId: string | null) => Effect.Effect<ReadonlyArray<ActiveSession>>
  readonly signOut: (userId: string, id: string) => Effect.Effect<boolean>
  /** Signs out every session but `currentId`, and says how many. */
  readonly signOutOthers: (userId: string, currentId: string) => Effect.Effect<number>
}>()("aruvi/Sessions") {
  static readonly layer = Layer.effect(
    Sessions,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const libraries = yield* Libraries

      const list = (userId: string, currentId: string | null) =>
        Effect.flatMap(DateTime.now, (now) => sql`
          SELECT id, ipAddress AS ip_address, userAgent AS user_agent, createdAt AS created_at, updatedAt AS updated_at
          FROM session WHERE userId = ${userId} AND expiresAt > ${DateTime.formatIso(now)}
          ORDER BY updatedAt DESC
        `).pipe(
          Effect.flatMap(decodeSessionRows),
          // This device first, then the rest by when they were last used.
          Effect.map((rows) => [...rows].sort((a, b) => Number(b.id === currentId) - Number(a.id === currentId))),
          Effect.map((rows) =>
            rows.map((row): ActiveSession => ({
              id: row.id,
              device: describeDevice(row.user_agent),
              // An all-zero address is a placeholder, such as for a local connection.
              ipAddress: row.ip_address === null || /^[0:.]*$/.test(row.ip_address) ? null : row.ip_address,
              signedInAt: toMs(row.created_at),
              lastActiveAt: toMs(row.updated_at),
              current: row.id === currentId
            }))
          ),
          Effect.orDie
        )

      const signOut = (userId: string, id: string) =>
        sql<{ id: string }>`DELETE FROM session WHERE id = ${id} AND userId = ${userId} RETURNING id`.pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.tap((done) => done ? libraries.hangUp(userId) : Effect.void),
          Effect.orDie
        )

      const signOutOthers = (userId: string, currentId: string) =>
        sql<{ id: string }>`DELETE FROM session WHERE userId = ${userId} AND id != ${currentId} RETURNING id`.pipe(
          Effect.map((rows) => rows.length),
          Effect.tap((count) => count > 0 ? libraries.hangUp(userId) : Effect.void),
          Effect.orDie
        )

      return Sessions.of({ list, signOut, signOutOthers })
    })
  )
}
