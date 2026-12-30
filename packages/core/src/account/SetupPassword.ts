import { Context, Effect, Layer, Redacted } from "effect"
import { Digest } from "effect/crypto"
import { SqlClient } from "effect/sql"
import { AppConfig } from "../AppConfig.ts"

/** Any other length is treated as if none was set, since nobody could sign in with it. */
const LENGTH = { min: 10, max: 256 }

/** True until someone has an account. People who were added but haven't chosen a password don't have one yet. */
export const firstRun = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const [row] = yield* sql<{ taken: number }>`SELECT EXISTS (SELECT 1 FROM account) AS taken`
  return row?.taken !== 1
}).pipe(Effect.orDie)

const encoder = new TextEncoder()

/**
 * The password the owner chose on Cloudflare. It proves the first account is
 * theirs, and becomes that account's password. After that it means nothing,
 * until the owner puts a new one there because they forgot theirs.
 */
export class SetupPassword extends Context.Service<SetupPassword, {
  /** Whether it's set, or still missing (or too short). */
  readonly state: "password" | "missing"
  /** Whether this is it. Never true when none is set. */
  readonly check: (password: string) => Effect.Effect<boolean>
  /** The slow hash of the last one that became the owner's password, so it can't do that again. */
  readonly used: Effect.Effect<string | undefined>
  /** Remembers it as used, just after it became this account's password. */
  readonly markUsed: (userId: string) => Effect.Effect<void>
}>()("aruvi/SetupPassword") {
  static readonly layer = Layer.effect(
    SetupPassword,
    Effect.gen(function*() {
      const { setupPassword } = yield* AppConfig
      const digest = yield* Digest.Digest
      const sql = yield* SqlClient.SqlClient
      const expected = Redacted.value(setupPassword)
      const state = expected.length < LENGTH.min || expected.length > LENGTH.max ? "missing" : "password"
      // Comparing hashes takes the same time however close a guess is.
      const hash = (value: string) => digest.digestHex(Digest.sha256, encoder.encode(value)).pipe(Effect.orDie)
      const check = (password: string) =>
        state === "password"
          ? Effect.map(Effect.all([hash(password), hash(expected)]), ([given, wanted]) => given === wanted)
          : Effect.succeed(false)
      const used = sql<{ hash: string }>`SELECT hash FROM setup_password`.pipe(Effect.map(([row]) => row?.hash), Effect.orDie)
      const markUsed = (userId: string) =>
        sql`
          INSERT INTO setup_password (id, hash) SELECT 1, password FROM account WHERE userId = ${userId} AND password IS NOT NULL
          ON CONFLICT (id) DO UPDATE SET hash = excluded.hash
        `.pipe(Effect.asVoid, Effect.orDie)
      return SetupPassword.of({ state, check, used, markUsed })
    })
  )
}
