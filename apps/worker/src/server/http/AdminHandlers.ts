import { AiAdmin } from "@aruvi/core/ai/AiAdmin"
import { Api } from "@aruvi/api/Api"
import { BadRequest, NotFound } from "@aruvi/api/Errors"
import { InstanceSettings } from "@aruvi/core/account/InstanceSettings"
import type { Limits } from "@aruvi/api/domain/Limits"
import { Usage } from "@aruvi/core/account/Usage"
import { AppConfig } from "@aruvi/core/AppConfig"
import { hostingStatus } from "@aruvi/core/ops/Hosting"
import { automaticUpdates } from "@aruvi/core/ops/Updates"
import { DateTime, Effect, Schema } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { SqlClient } from "effect/sql"
import { Auth } from "../Auth.ts"
import { requireAdmin } from "./AuthorizationLive.ts"

const UserRow = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  role: Schema.NullOr(Schema.String),
  createdAt: Schema.Union([Schema.Finite, Schema.String])
})

const notSent = {
  setup: "Cloudflare didn't send the email. Check that email is set up for this Aruvi.",
  tooMany: "They already got a few emails this hour. Try again later.",
  failed: "The email didn't go out. Try again in a few minutes."
}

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
          Effect.andThen(sql`SELECT id, email, role, createdAt FROM user ORDER BY createdAt`),
          Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(UserRow))),
          Effect.zipWith(usage.each, (rows, used) =>
            rows.map((row) => ({
              id: row.id,
              email: row.email,
              role: row.role === "admin" ? "admin" as const : "member" as const,
              createdAt: DateTime.toEpochMillis(DateTime.makeUnsafe(row.createdAt)),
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
      .handle("newPassword", ({ params, request }) =>
        Effect.gen(function*() {
          const admin = yield* requireAdmin
          if (params.id === admin.id) return yield* new BadRequest({ message: "Change your own password in Settings." })
          const [row] = yield* sql<{ id: string; email: string }>`SELECT id, email FROM user WHERE id = ${params.id}`.pipe(Effect.orDie)
          if (row === undefined) return yield* new NotFound({ message: "That account doesn't exist." })
          yield* auth.emailNewPassword(row, new Headers(request.headers)).pipe(
            Effect.mapError(({ reason }) => new BadRequest({ message: notSent[reason] }))
          )
        }))
      .handle("ai", () => withAi(Effect.void))
      .handle("setAiJobs", ({ payload }) => withAi(ai.update(payload)))
      .handle("backfillAi", () => withAi(ai.catchUpAll))
  })
)
