import { AiAdmin } from "@aruvi/core/ai/AiAdmin"
import { Api } from "@aruvi/api/Api"
import { Themselves } from "@aruvi/api/Authorization"
import { roleOf } from "@aruvi/api/domain/User"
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

const UserRow = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  role: Schema.NullOr(Schema.String),
  createdAt: Schema.Union([Schema.Finite, Schema.String])
})

const limitsOf = ({ aiLimit, filesLimit, signup }: Limits): Limits => ({ aiLimit, filesLimit, signup })

export const AdminHandlers = HttpApiBuilder.group(
  Api,
  "admin",
  Effect.fn(function*(handlers) {
    const sql = yield* SqlClient.SqlClient
    const auth = yield* Auth
    const settings = yield* InstanceSettings
    const usage = yield* Usage

    const ai = yield* AiAdmin
    const withAi = <E>(effect: Effect.Effect<void, E>) => Effect.andThen(effect, ai.instance)

    const config = yield* AppConfig

    return handlers
      .handle("settings", () => automaticUpdates.pipe(Effect.map((automaticUpdates) => ({ version: config.version, automaticUpdates }))))
      .handle("hosting", () => hostingStatus.pipe(Effect.provideService(SqlClient.SqlClient, sql)))
      .handle("updateHosting", ({ payload }) =>
        settings.update({ paid: payload.paid }).pipe(Effect.andThen(ai.catchUpAll), Effect.andThen(hostingStatus), Effect.provideService(SqlClient.SqlClient, sql)))
      .handle("limits", () => Effect.map(settings.get, limitsOf))
      .handle("setLimits", ({ payload }) =>
        settings.update(payload).pipe(
          Effect.tap(payload.aiLimit === undefined && payload.filesLimit === undefined ? Effect.void : ai.catchUpAll),
          Effect.map(limitsOf)
        ))
      .handle("users", () =>
        sql`SELECT id, email, role, createdAt FROM user ORDER BY createdAt`.pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(UserRow))),
          Effect.zipWith(usage.each, (rows, used) =>
            rows.map((row) => ({
              id: row.id,
              email: row.email,
              role: roleOf(row.role),
              createdAt: DateTime.toEpochMillis(DateTime.makeUnsafe(row.createdAt)),
              filesBytes: used.get(row.id)?.filesBytes ?? 0,
              aiToday: Math.round(used.get(row.id)?.aiUnits ?? 0)
            }))
          ),
          Effect.catchTag(["SqlError", "SchemaError"], Effect.die)
        ))
      .handle("deleteUser", ({ params }) =>
        Effect.gen(function*() {
          if (params.id === (yield* Themselves)) {
            return yield* new BadRequest({ message: "Delete your own account from Settings." })
          }
          const [row] = yield* sql<{ id: string }>`SELECT id FROM user WHERE id = ${params.id}`.pipe(Effect.orDie)
          if (row === undefined) return yield* new NotFound({ message: "That account doesn't exist." })
          yield* auth.deleteAccount(params.id)
        }))
      .handle("ai", () => withAi(Effect.void))
      .handle("setAiJobs", ({ payload }) => withAi(ai.update(payload)))
      .handle("backfillAi", () => withAi(ai.catchUpAll))
  })
)
