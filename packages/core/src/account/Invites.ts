import { NotFound } from "@aruvi/api/Errors"
import { Clock, Context, Effect, Layer, Schema } from "effect"
import { Base64Url } from "effect/encoding"
import { Digest, SecureRandom } from "effect/crypto"
import { SqlClient } from "effect/sql"
import { decodeRows, newId } from "../Database.ts"

/** How long an invite link works. */
export const INVITE_DAYS = 7
const DAY = 24 * 60 * 60 * 1000
const MAX_OPEN = 100

const InviteRow = Schema.Struct({ id: Schema.String, created_at: Schema.Finite, expires_at: Schema.Finite })
const decodeInvites = decodeRows(InviteRow)

export interface Invite {
  readonly id: string
  readonly createdAt: number
  readonly expiresAt: number
}

const encoder = new TextEncoder()

/**
 * Invite links: each lets one person make an account, even while sign-ups
 * are off, for a week. Only a hash of the token is kept, so a link shows
 * once, when the admin makes it.
 */
export class Invites extends Context.Service<Invites, {
  /** Links not yet used and not yet expired. */
  readonly list: Effect.Effect<ReadonlyArray<Invite>>
  readonly create: (adminId: string) => Effect.Effect<{ invite: Invite; token: string }>
  readonly revoke: (id: string) => Effect.Effect<void, NotFound>
  /** Whether a token still lets someone sign up. */
  readonly isOpen: (token: string) => Effect.Effect<boolean>
  /**
   * Holds an invite for a sign-up in progress, so two people can't use one
   * link at once. Returns false when it's used, expired or unknown.
   */
  readonly claim: (token: string) => Effect.Effect<boolean>
  /** Finishes a claimed invite: the account it made, or nothing when sign-up failed and the link stays usable. */
  readonly settle: (token: string, userId: string | undefined) => Effect.Effect<void>
}>()("aruvi/Invites") {
  static readonly layer = Layer.effect(
    Invites,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const digest = yield* Digest.Digest
      const random = yield* SecureRandom.SecureRandom
      const hash = (token: string) =>
        digest.digestHex(Digest.sha256, encoder.encode(token)).pipe(Effect.orDie)

      const list = Effect.gen(function*() {
        const now = yield* Clock.currentTimeMillis
        const rows = yield* sql`
          SELECT id, created_at, expires_at FROM invites
          WHERE used_at IS NULL AND expires_at > ${now} ORDER BY created_at DESC
        `.pipe(Effect.flatMap(decodeInvites), Effect.orDie)
        return rows.map((row): Invite => ({ id: row.id, createdAt: row.created_at, expiresAt: row.expires_at }))
      })

      const create = Effect.fn("Invites.create")(function*(adminId: string) {
        const now = yield* Clock.currentTimeMillis
        // Used and expired links have done their job.
        yield* sql`DELETE FROM invites WHERE expires_at <= ${now} OR (used_at IS NOT NULL AND used_by IS NOT NULL)`.pipe(Effect.orDie)
        const open = yield* list
        if (open.length >= MAX_OPEN) {
          yield* sql`DELETE FROM invites WHERE id = ${open[open.length - 1]!.id}`.pipe(Effect.orDie)
        }
        const token = Base64Url.encode(yield* random.randomBytes(24))
        const invite: Invite = { id: newId(), createdAt: now, expiresAt: now + INVITE_DAYS * DAY }
        yield* sql`INSERT INTO invites ${
          sql.insert({ id: invite.id, user_id: adminId, token_hash: yield* hash(token), created_at: now, expires_at: invite.expiresAt })
        }`.pipe(Effect.orDie)
        return { invite, token }
      })

      const revoke = Effect.fn("Invites.revoke")(function*(id: string) {
        const deleted = yield* sql<{ id: string }>`DELETE FROM invites WHERE id = ${id} AND used_by IS NULL RETURNING id`.pipe(Effect.orDie)
        if (deleted.length === 0) return yield* new NotFound({ message: "That invite link doesn't exist." })
      })

      const isOpen = (token: string) =>
        Effect.gen(function*() {
          if (token === "" || token.length > 100) return false
          const now = yield* Clock.currentTimeMillis
          const rows = yield* sql`
            SELECT id FROM invites WHERE token_hash = ${yield* hash(token)} AND used_at IS NULL AND expires_at > ${now}
          `.pipe(Effect.orDie)
          return rows.length > 0
        })

      const claim = (token: string) =>
        Effect.gen(function*() {
          if (token === "" || token.length > 100) return false
          const now = yield* Clock.currentTimeMillis
          const rows = yield* sql`
            UPDATE invites SET used_at = ${now}
            WHERE token_hash = ${yield* hash(token)} AND used_at IS NULL AND expires_at > ${now}
            RETURNING id
          `.pipe(Effect.orDie)
          return rows.length > 0
        })

      const settle = (token: string, userId: string | undefined) =>
        Effect.gen(function*() {
          const tokenHash = yield* hash(token)
          yield* (userId === undefined
            ? sql`UPDATE invites SET used_at = NULL WHERE token_hash = ${tokenHash} AND used_by IS NULL`
            : sql`UPDATE invites SET used_by = ${userId} WHERE token_hash = ${tokenHash} AND used_at IS NOT NULL AND used_by IS NULL`
          ).pipe(Effect.orDie)
        })

      return Invites.of({ list, create, revoke, isOpen, claim, settle })
    })
  )
}
