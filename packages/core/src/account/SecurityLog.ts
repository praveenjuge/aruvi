import { Clock, Effect } from "effect"
import { SqlClient } from "effect/sql"
import { newId } from "../Database.ts"
import { describeDevice } from "./Device.ts"

/** How often a run of wrong passwords shows in the log: once an hour is enough to notice. */
const FAILED_SIGN_IN_QUIET = 60 * 60 * 1000

/** Something about getting in to an account that its owner should see. */
export interface SecurityNote {
  readonly actorKind: "person" | "agent" | "system"
  readonly source: "web" | "mcp"
  readonly action: "sign-in" | "failed-sign-in" | "reset-password" | "change-password" | "connect-agent"
  readonly summary: string
  readonly clientId?: string
  readonly clientName?: string
}

const byPerson = (action: SecurityNote["action"], summary: string): SecurityNote => ({ actorKind: "person", source: "web", action, summary })

export const securityNotes = {
  signedIn: (userAgent: string | null) => byPerson("sign-in", `Signed in from ${describeDevice(userAgent)}`),
  /** A first or a new password, chosen with a personal link. */
  passwordChosen: (userAgent: string | null) => byPerson("reset-password", `Chose a password with a personal link from ${describeDevice(userAgent)}`),
  /** The owner is back in with a new password from Cloudflare. */
  passwordFromCloudflare: (userAgent: string | null) => byPerson("reset-password", `Took the new password from Cloudflare, signing in from ${describeDevice(userAgent)}`),
  /** A new password, chosen in Settings with the old one. */
  passwordChanged: (userAgent: string | null) => byPerson("change-password", `Changed the password from ${describeDevice(userAgent)}`),
  failedSignIn: (userAgent: string | null): SecurityNote => ({
    actorKind: "system",
    source: "web",
    action: "failed-sign-in",
    summary: `Someone tried to sign in with a wrong password from ${describeDevice(userAgent)}`
  }),
  agentConnected: (clientId: string, clientName: string): SecurityNote => ({
    actorKind: "agent",
    source: "mcp",
    action: "connect-agent",
    summary: `Connected ${clientName}`,
    clientId,
    clientName
  })
}

/**
 * Writes a note from the accounts in the person's activity log, so something
 * they didn't do stands out. These entries can't be undone.
 */
export const recordSecurityNote = Effect.fn("SecurityLog.record")(function*(note: SecurityNote) {
  const sql = yield* SqlClient.SqlClient
  const now = yield* Clock.currentTimeMillis
  if (note.action === "failed-sign-in") {
    const [recent] = yield* sql<{ id: string }>`
      SELECT id FROM activity WHERE action = 'failed-sign-in' AND created_at > ${now - FAILED_SIGN_IN_QUIET} LIMIT 1
    `
    if (recent !== undefined) return
  }
  yield* sql`INSERT INTO activity ${
    sql.insert({
      id: newId(),
      actor_kind: note.actorKind,
      client_id: note.clientId ?? null,
      client_name: note.clientName ?? null,
      source: note.source,
      action: note.action,
      summary: note.summary,
      created_at: now
    })
  }`
}, Effect.orDie)
