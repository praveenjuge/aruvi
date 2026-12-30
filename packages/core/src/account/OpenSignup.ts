import { Clock, Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { InstanceSettings } from "./InstanceSettings.ts"

/** Longer than any sign-up takes. */
const HOLD = 60_000

/**
 * Signing up without being added by the admin, once the admin allows it. Nobody can be
 * emailed, so what keeps made-up accounts from piling up is a cap on how many
 * accounts there can be.
 */
export class OpenSignup extends Context.Service<OpenSignup, {
  readonly isOpen: Effect.Effect<boolean>
  /** Holds a place for a sign-up in progress, so a crowd at once can't go over the cap. False when there's none. */
  readonly claim: Effect.Effect<boolean>
  /** Lets go of a held place, once its sign-up is done or has failed. */
  readonly settle: Effect.Effect<void>
}>()("aruvi/OpenSignup") {
  static readonly layer = Layer.effect(
    OpenSignup,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const settings = yield* InstanceSettings
      let held: ReadonlyArray<number> = []

      const placesLeft = Effect.gen(function*() {
        const { accountLimit, signup } = yield* settings.get
        if (signup !== "open") return 0
        const now = yield* Clock.currentTimeMillis
        const [row] = yield* sql<{ people: number }>`SELECT COUNT(*) AS people FROM user`.pipe(Effect.orDie)
        held = held.filter((at) => at > now - HOLD)
        return accountLimit - row!.people - held.length
      })
      const claim = Effect.gen(function*() {
        if ((yield* placesLeft) <= 0) return false
        held = [...held, yield* Clock.currentTimeMillis]
        return true
      })
      return OpenSignup.of({ isOpen: Effect.map(placesLeft, (left) => left > 0), claim, settle: Effect.sync(() => void (held = held.slice(1))) })
    })
  )
}
