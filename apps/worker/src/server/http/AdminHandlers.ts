import { AiAdmin } from "@aruvi/core/ai/AiAdmin"
import { Api } from "@aruvi/api/Api"
import { BadRequest, NotFound } from "@aruvi/api/Errors"
import { InstanceSettings } from "@aruvi/core/account/InstanceSettings"
import type { Limits } from "@aruvi/api/domain/Limits"
import { Usage } from "@aruvi/core/account/Usage"
import { Address } from "@aruvi/core/Address"
import { AppConfig } from "@aruvi/core/AppConfig"
import { hostingStatus } from "@aruvi/core/ops/Hosting"
import { automaticUpdates } from "@aruvi/core/ops/Updates"
import { DateTime, type Duration, Effect, Schema } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { SqlClient } from "effect/sql"
import { Auth } from "../Auth.ts"
import { requireAdmin } from "./AuthorizationLive.ts"

const UserRow = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  role: Schema.NullOr(Schema.String),
  createdAt: Schema.Union([Schema.Finite, Schema.String]),
  joined: Schema.Finite
})

/** What Better Auth takes when someone signs in, so nobody is added who then can't. */
const isEmail = Schema.is(Schema.String.check(Schema.isPattern(/^(?!\.)(?!.*\.\.)[\w'+\-.]*[\w+-]@([a-z\d][a-z\d-]*\.)+[a-z]{2,}$/i), Schema.isMaxLength(254)))

const limitsOf = ({ accountLimit, aiLimit, filesLimit, signup }: Limits): Limits => ({ accountLimit, aiLimit, filesLimit, signup })

export const AdminHandlers = HttpApiBuilder.group(
  Api,
  "admin",
  Effect.fn(function*(handlers) {
    const sql = yield* SqlClient.SqlClient
    const auth = yield* Auth
    const settings = yield* InstanceSettings
    const usage = yield* Usage

    const ai = yield* AiAdmin
    /** Runs an AI change as the admin, then answers with the instance's AI as it now stands. */
    const withAi = <E>(effect: Effect.Effect<void, E>) => requireAdmin.pipe(Effect.andThen(effect), Effect.andThen(ai.instance))

    const config = yield* AppConfig
    const address = yield* Address

    const joined = sql`EXISTS (SELECT 1 FROM account WHERE account.userId = user.id)`
    const linkTo = ({ id, email }: { readonly id: string; readonly email: string }, lasts: Duration.Input) =>
      Effect.map(auth.createLink(id, lasts), ({ token, expiresAt }) => ({ email, url: `${address.publicUrl}/password?token=${token}`, expiresAt }))

    return handlers
      .handle("settings", () => requireAdmin.pipe(Effect.andThen(automaticUpdates), Effect.map((automaticUpdates) => ({ version: config.version, automaticUpdates }))))
      .handle("hosting", () => requireAdmin.pipe(Effect.andThen(hostingStatus), Effect.provideService(SqlClient.SqlClient, sql)))
      .handle("updateHosting", ({ payload }) =>
        requireAdmin.pipe(Effect.andThen(settings.update({ paid: payload.paid })), Effect.andThen(ai.catchUpAll), Effect.andThen(hostingStatus), Effect.provideService(SqlClient.SqlClient, sql)))
      .handle("limits", () => Effect.andThen(requireAdmin, Effect.map(settings.get, limitsOf)))
      .handle("setLimits", ({ payload }) =>
        requireAdmin.pipe(
          Effect.andThen(settings.update(payload)),
          // AI that waited for the next day may go on.
          Effect.tap(payload.aiLimit === undefined ? Effect.void : ai.catchUpAll),
          Effect.map(limitsOf)
        ))
      .handle("users", () =>
        requireAdmin.pipe(
          Effect.andThen(sql`SELECT id, email, role, createdAt, ${joined} AS joined FROM user ORDER BY createdAt`),
          Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(UserRow))),
          Effect.zipWith(usage.each, (rows, used) =>
            rows.map((row) => ({
              id: row.id,
              email: row.email,
              role: row.role === "admin" ? "admin" as const : "member" as const,
              createdAt: DateTime.toEpochMillis(DateTime.makeUnsafe(row.createdAt)),
              joined: row.joined === 1,
              filesBytes: used.get(row.id)?.filesBytes ?? 0,
              aiToday: Math.round(used.get(row.id)?.aiUnits ?? 0)
            }))
          ),
          Effect.catchTag(["SqlError", "SchemaError"], Effect.die)
        ))
      .handle("deleteUser", ({ params }) =>
        Effect.gen(function*() {
          const admin = yield* requireAdmin
          if (params.id === admin.id) {
            return yield* new BadRequest({ message: "Delete your own account from Settings." })
          }
          const [row] = yield* sql<{ id: string }>`SELECT id FROM user WHERE id = ${params.id}`.pipe(Effect.orDie)
          if (row === undefined) return yield* new NotFound({ message: "That account doesn't exist." })
          yield* auth.deleteAccount(params.id)
        }))
      .handle("addUser", ({ payload }) =>
        Effect.gen(function*() {
          yield* requireAdmin
          const email = payload.email.trim().toLowerCase()
          if (!isEmail(email)) return yield* new BadRequest({ message: "That doesn't look like an email address." })
          const id = yield* auth.addPerson(email)
          if (id === undefined) return yield* new BadRequest({ message: `${email} is already here.` })
          return yield* linkTo({ id, email }, "7 days")
        }))
      .handle("createLink", ({ params }) =>
        Effect.gen(function*() {
          const admin = yield* requireAdmin
          // Someone at the admin's open browser mustn't be able to take the account over.
          if (params.id === admin.id) {
            return yield* new BadRequest({ message: "Change your own password in Settings." })
          }
          const [row] = yield* sql<{ id: string; email: string; joined: number }>`SELECT id, email, ${joined} AS joined FROM user WHERE id = ${params.id}`.pipe(Effect.orDie)
          if (row === undefined) return yield* new NotFound({ message: "That account doesn't exist." })
          // A link to a library with things in it works for a shorter time.
          return yield* linkTo(row, row.joined === 1 ? "1 day" : "7 days")
        }))
      .handle("ai", () => withAi(Effect.void))
      .handle("setAiJobs", ({ payload }) => withAi(ai.update(payload)))
      .handle("backfillAi", () => withAi(ai.catchUpAll))
  })
)
