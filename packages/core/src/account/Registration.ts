import { Context, Effect, Layer, Semaphore } from "effect"
import { SqlClient } from "effect/sql"
import { EmailSetup } from "./Email.ts"
import { InstanceSettings } from "./InstanceSettings.ts"

/** Who may have an account here. An account is only ever made for someone who opened a link in their email. */
export class Registration extends Context.Service<Registration, {
  /** Whose account is the admin's, once they've shown the address is theirs. */
  readonly adminEmail: string
  readonly admin: Effect.Effect<{ readonly id: string; readonly email: string } | undefined>
  /** `admin` until the admin has an account: only they can make one. Then `open` while the admin lets anyone register and there's room. */
  readonly state: Effect.Effect<"admin" | "open" | "closed">
  /** Whether this email may get an account now. */
  readonly allows: (email: string) => Effect.Effect<boolean>
  /** Makes accounts one at a time, so a crowd at once can't go over the cap or make two admins. */
  readonly oneAtATime: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
}>()("aruvi/Registration") {
  static readonly layer = Layer.effect(
    Registration,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const settings = yield* InstanceSettings
      const adminEmail = (yield* EmailSetup).adminEmail
      const turns = yield* Semaphore.make(1)

      const admin = sql<{ id: string; email: string }>`SELECT id, email FROM user WHERE role = 'admin' LIMIT 1`.pipe(Effect.map(([row]) => row), Effect.orDie)
      const state = Effect.gen(function*() {
        if ((yield* admin) === undefined) return "admin"
        const { accountLimit, signup } = yield* settings.get
        if (signup !== "open") return "closed"
        const [row] = yield* sql<{ people: number }>`SELECT COUNT(*) AS people FROM user`.pipe(Effect.orDie)
        return row!.people < accountLimit ? "open" : "closed"
      })
      const allows = (email: string) => email === adminEmail ? Effect.succeed(true) : Effect.map(state, (state) => state === "open")
      return Registration.of({ adminEmail, admin, state, allows, oneAtATime: Semaphore.withPermit(turns) })
    })
  )
}
