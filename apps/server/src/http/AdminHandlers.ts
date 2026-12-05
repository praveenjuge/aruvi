import { AiAdmin } from "@aruvi/core/ai/AiAdmin"
import { Api } from "@aruvi/api/Api"
import { BadRequest, NotFound } from "@aruvi/api/Errors"
import { InstanceSettings } from "@aruvi/core/InstanceSettings"
import { Effect, Schema } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { SqlClient } from "effect/sql"
import { Auth } from "../Auth.ts"
import { requireAdmin } from "./AuthorizationLive.ts"

const UserRow = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  name: Schema.String,
  role: Schema.NullOr(Schema.String),
  createdAt: Schema.Union([Schema.Finite, Schema.String])
})

export const AdminHandlers = HttpApiBuilder.group(
  Api,
  "admin",
  Effect.fn(function*(handlers) {
    const settings = yield* InstanceSettings
    const sql = yield* SqlClient.SqlClient
    const auth = yield* Auth

    const ai = yield* AiAdmin
    /** Runs an AI change as the admin, then answers with the instance's AI as it now stands. */
    const withAi = <E>(effect: Effect.Effect<void, E>) => requireAdmin.pipe(Effect.andThen(effect), Effect.andThen(ai.instance))

    const current = Effect.map(settings.get, (data) => ({ ...data, signupForcedOff: settings.signupForcedOff }))

    return handlers
      .handle("settings", () => Effect.andThen(requireAdmin, current))
      .handle("updateSettings", ({ payload }) =>
        requireAdmin.pipe(
          Effect.andThen(settings.update(payload)),
          Effect.andThen(current)
        ))
      .handle("users", () =>
        requireAdmin.pipe(
          Effect.andThen(sql`SELECT id, email, name, role, createdAt FROM user ORDER BY createdAt`),
          Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(UserRow))),
          Effect.map((rows) =>
            rows.map((row) => ({
              id: row.id,
              email: row.email,
              name: row.name,
              role: row.role === "admin" ? "admin" as const : "member" as const,
              createdAt: typeof row.createdAt === "number" ? row.createdAt : Date.parse(row.createdAt)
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
      .handle("ai", () => withAi(Effect.void))
      .handle("setAi", ({ payload }) => withAi(ai.configure("instance", payload)))
      .handle("clearAi", () => withAi(ai.clear("instance")))
      .handle("setAiJobs", ({ payload }) => withAi(ai.setJobs(payload)))
      .handle("backfillAi", () => withAi(ai.backfillAll))
  })
)
