import type { Access, ApiToken } from "@aruvi/api/domain/Access"
import { BadRequest, NotFound } from "@aruvi/api/Errors"
import { Clock, Context, Effect, Layer, Schema } from "effect"
import { Base64Url } from "effect/encoding"
import { Digest, SecureRandom } from "effect/crypto"
import { SqlClient } from "effect/sql"
import { decodeRows, newId } from "../Database.ts"
import { Libraries } from "./Libraries.ts"

/** Every personal token starts with this, so a leaked one is easy to spot and route. */
export const TOKEN_PREFIX = "aruvi_"
const MAX_TOKENS = 50

const TokenRow = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  access: Schema.Literals(["read", "write"]),
  created_at: Schema.Finite,
  last_used_at: Schema.NullOr(Schema.Finite)
})
const decodeTokenRows = decodeRows(TokenRow)
const decodeOwners = decodeRows(Schema.Struct({ ...TokenRow.fields, user_id: Schema.String }))

const toToken = (row: typeof TokenRow.Type): ApiToken => ({
  id: row.id,
  name: row.name,
  access: row.access,
  createdAt: row.created_at,
  lastUsedAt: row.last_used_at
})

const encoder = new TextEncoder()

/** The token a request carries, as stored: its SHA-256 hash. */
const hashToken = Effect.fnUntraced(function*(secret: string) {
  return yield* (yield* Digest.Digest).digestHex(Digest.sha256, encoder.encode(secret))
})

export interface TokenOwner {
  readonly userId: string
  readonly token: ApiToken
}

/**
 * Personal API tokens: long random secrets for scripts, shortcuts and
 * automations, each named and limited to reading or allowed to write.
 * Only a hash is kept, so a token shows once, when it's made.
 */
export class ApiTokens extends Context.Service<ApiTokens, {
  readonly list: (userId: string) => Effect.Effect<ReadonlyArray<ApiToken>>
  readonly create: (userId: string, name: string, access: Access) => Effect.Effect<{ token: ApiToken; secret: string }, BadRequest>
  readonly remove: (userId: string, id: string) => Effect.Effect<void, NotFound>
  /** The token's owner, or nothing when it isn't a live token. Notes when it was last used. */
  readonly verify: (secret: string) => Effect.Effect<TokenOwner | undefined>
}>()("aruvi/ApiTokens") {
  static readonly layer = Layer.effect(
    ApiTokens,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const digest = yield* Digest.Digest
      const random = yield* SecureRandom.SecureRandom
      const libraries = yield* Libraries
      const hash = (secret: string) => hashToken(secret).pipe(Effect.provideService(Digest.Digest, digest), Effect.orDie)

      const list = (userId: string) =>
        sql`SELECT id, name, access, created_at, last_used_at FROM api_tokens WHERE user_id = ${userId} ORDER BY created_at DESC`.pipe(
          Effect.flatMap(decodeTokenRows),
          Effect.map((rows) => rows.map(toToken)),
          Effect.orDie
        )

      const create = Effect.fn("ApiTokens.create")(function*(userId: string, name: string, access: Access) {
        const trimmed = name.trim()
        if (trimmed === "") return yield* new BadRequest({ message: "Give the token a name, such as the app that will use it." })
        const [count] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM api_tokens WHERE user_id = ${userId}`.pipe(Effect.orDie)
        if ((count?.n ?? 0) >= MAX_TOKENS) return yield* new BadRequest({ message: `You can have up to ${MAX_TOKENS} tokens. Delete one you no longer use.` })
        const secret = `${TOKEN_PREFIX}${Base64Url.encode(yield* random.randomBytes(32))}`
        const now = yield* Clock.currentTimeMillis
        const token: ApiToken = { id: newId(), name: trimmed, access, createdAt: now, lastUsedAt: null }
        yield* sql`INSERT INTO api_tokens ${
          sql.insert({ id: token.id, user_id: userId, name: token.name, token_hash: yield* hash(secret), access, created_at: now })
        }`.pipe(Effect.orDie)
        return { token, secret }
      })

      const remove = Effect.fn("ApiTokens.remove")(function*(userId: string, id: string) {
        const deleted = yield* sql<{ id: string }>`DELETE FROM api_tokens WHERE id = ${id} AND user_id = ${userId} RETURNING id`.pipe(Effect.orDie)
        if (deleted.length === 0) return yield* new NotFound({ message: "That token doesn't exist." })
        yield* libraries.hangUp(userId)
      })

      // Writing the last-used time on every request would be wasteful; once a minute is plenty.
      const lastUse = new Map<string, number>()
      const verify = (secret: string) =>
        Effect.gen(function*() {
          if (!secret.startsWith(TOKEN_PREFIX) || secret.length > 200) return undefined
          const [row] = yield* sql`
            SELECT id, user_id, name, access, created_at, last_used_at FROM api_tokens WHERE token_hash = ${yield* hash(secret)}
          `.pipe(Effect.flatMap(decodeOwners), Effect.orDie)
          if (row === undefined) return undefined
          const now = yield* Clock.currentTimeMillis
          const last = lastUse.get(row.id)
          if (last === undefined || last < now - 60_000) {
            lastUse.set(row.id, now)
            yield* sql`UPDATE api_tokens SET last_used_at = ${now} WHERE id = ${row.id}`.pipe(Effect.orDie)
          }
          return { userId: row.user_id, token: toToken(row) } satisfies TokenOwner
        })

      return ApiTokens.of({ list, create, remove, verify })
    })
  )
}
