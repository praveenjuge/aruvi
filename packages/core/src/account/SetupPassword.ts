import { Context, Effect, Layer, Redacted } from "effect"
import { Digest } from "effect/crypto"
import { AppConfig } from "../AppConfig.ts"

/** Shorter ones are treated as if none was set, since anyone can reach the page that asks for it. */
export const SETUP_PASSWORD_LENGTH = 10

const encoder = new TextEncoder()

/**
 * The password the owner chose while deploying. It proves the first account
 * is theirs, and lets them back in when they forget their own password.
 */
export class SetupPassword extends Context.Service<SetupPassword, {
  /** Whether it's asked for, not needed here, or needed but not set (or too short). */
  readonly state: "none" | "password" | "missing"
  /** Whether this is it. Never true when none is set. */
  readonly check: (password: string) => Effect.Effect<boolean>
}>()("aruvi/SetupPassword") {
  static readonly layer = Layer.effect(
    SetupPassword,
    Effect.gen(function*() {
      const { setupPassword } = yield* AppConfig
      const digest = yield* Digest.Digest
      const expected = setupPassword === undefined ? "" : Redacted.value(setupPassword)
      const state = setupPassword === undefined ? "none" : expected.length < SETUP_PASSWORD_LENGTH ? "missing" : "password"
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
