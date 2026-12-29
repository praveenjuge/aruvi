import { Context, Effect, Layer, Redacted } from "effect"
import { Digest } from "effect/crypto"
import { SqlClient } from "effect/sql"
import { AppConfig } from "../AppConfig.ts"

/** Shorter ones are treated as if none was set, since anyone can reach the page that asks for it. */
export const SETUP_PASSWORD_LENGTH = 10

/** True until the first account exists. */
export const firstRun = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const [row] = yield* sql<{ taken: number }>`SELECT EXISTS (SELECT 1 FROM user) AS taken`
  return row?.taken !== 1
}).pipe(Effect.orDie)

const encoder = new TextEncoder()

/**
 * The password the owner chose while deploying. It proves the first account
 * is theirs, and lets them back in when they forget their own password.
 */
export class SetupPassword extends Context.Service<SetupPassword, {
  /** Whether it's set, or still missing (or too short). */
  readonly state: "password" | "missing"
  /** Whether this is it. Never true when none is set. */
  readonly check: (password: string) => Effect.Effect<boolean>
}>()("aruvi/SetupPassword") {
  static readonly layer = Layer.effect(
    SetupPassword,
    Effect.gen(function*() {
      const { setupPassword } = yield* AppConfig
      const digest = yield* Digest.Digest
      const expected = Redacted.value(setupPassword)
      const state = expected.length < SETUP_PASSWORD_LENGTH ? "missing" : "password"
      // Comparing hashes takes the same time however close a guess is.
      const hash = (value: string) => digest.digestHex(Digest.sha256, encoder.encode(value)).pipe(Effect.orDie)
      const check = (password: string) =>
        state === "password"
          ? Effect.map(Effect.all([hash(password), hash(expected)]), ([given, wanted]) => given === wanted)
          : Effect.succeed(false)
      return SetupPassword.of({ state, check })
    })
  )
}
