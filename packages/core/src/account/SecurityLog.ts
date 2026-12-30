import { Clock, Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { newId } from "../Database.ts"
import { describeDevice } from "./Device.ts"

/** How often a run of wrong passwords shows in the log: once an hour is enough to notice. */
const failedSignInQuiet = 60 * 60 * 1000

/**
 * Notes sign-ins and newly connected agents in the person's activity log,
 * so something they didn't do stands out. These entries can't be undone.
 */
export class SecurityLog extends Context.Service<SecurityLog, {
  readonly signedIn: (userId: string, userAgent: string | null) => Effect.Effect<void>
  /** A wrong password for an account, by its email. Unknown emails are ignored. */
  readonly failedSignIn: (email: string, userAgent: string | null) => Effect.Effect<void>
  /** A new password, chosen with a reset link. */
  readonly passwordReset: (userId: string, userAgent: string | null) => Effect.Effect<void>
  /** A new password, chosen in Settings with the old one. */
  readonly passwordChanged: (userId: string, userAgent: string | null) => Effect.Effect<void>
  readonly agentConnected: (userId: string, clientId: string, clientName: string) => Effect.Effect<void>
}>()("aruvi/SecurityLog") {
  static readonly layer = Layer.effect(
    SecurityLog,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient

      const record = (userId: string, entry: {
        readonly actorKind: "person" | "agent" | "system"
        readonly clientId?: string
        readonly clientName?: string
        readonly source: string
        readonly action: string
        readonly summary: string
      }) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          sql`INSERT INTO activity ${
            sql.insert({
              id: newId(),
              user_id: userId,
              actor_kind: entry.actorKind,
              client_id: entry.clientId ?? null,
              client_name: entry.clientName ?? null,
              source: entry.source,
              action: entry.action,
              summary: entry.summary,
              created_at: now
            })
          }`).pipe(Effect.asVoid)

      const signedIn = (userId: string, userAgent: string | null) =>
        record(userId, { actorKind: "person", source: "web", action: "sign-in", summary: `Signed in from ${describeDevice(userAgent)}` }).pipe(
          Effect.orDie
        )

      const failedSignIn = (email: string, userAgent: string | null) =>
        Effect.gen(function*() {
          const [user] = yield* sql<{ id: string }>`SELECT id FROM user WHERE email = ${email.trim().toLowerCase()}`
          if (user === undefined) return
          const since = (yield* Clock.currentTimeMillis) - failedSignInQuiet
          const [recent] = yield* sql<{ id: string }>`
            SELECT id FROM activity WHERE user_id = ${user.id} AND action = 'failed-sign-in' AND created_at > ${since} LIMIT 1
          `
          if (recent !== undefined) return
          yield* record(user.id, {
            actorKind: "system",
            source: "web",
            action: "failed-sign-in",
            summary: `Someone tried to sign in with a wrong password from ${describeDevice(userAgent)}`
          })
        }).pipe(Effect.orDie)

      const passwordReset = (userId: string, userAgent: string | null) =>
        record(userId, {
          actorKind: "person",
          source: "web",
          action: "reset-password",
          summary: `Chose a new password with a reset link from ${describeDevice(userAgent)}`
        }).pipe(Effect.orDie)

      const passwordChanged = (userId: string, userAgent: string | null) =>
        record(userId, {
          actorKind: "person",
          source: "web",
          action: "change-password",
          summary: `Changed the password from ${describeDevice(userAgent)}`
        }).pipe(Effect.orDie)

      const agentConnected = (userId: string, clientId: string, clientName: string) =>
        record(userId, { actorKind: "agent", clientId, clientName, source: "mcp", action: "connect-agent", summary: `Connected ${clientName}` })
          .pipe(Effect.orDie)

      return SecurityLog.of({ signedIn, failedSignIn, passwordReset, passwordChanged, agentConnected })
    })
  )
}
