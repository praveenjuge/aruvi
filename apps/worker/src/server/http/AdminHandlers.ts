import { AiAdmin } from "@aruvi/core/ai/AiAdmin"
import { Api } from "@aruvi/api/Api"
import { BadRequest, NotFound } from "@aruvi/api/Errors"
import { InstanceSettings } from "@aruvi/core/InstanceSettings"
import { Invites } from "@aruvi/core/account/Invites"
import { Address } from "@aruvi/core/Address"
import { AppConfig } from "@aruvi/core/AppConfig"
import { goBack, hostingStatus, setPaidPlan } from "@aruvi/core/ops/Hosting"
import { automaticUpdates, availableUpdate, checkForUpdate } from "@aruvi/core/ops/Updates"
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

export const AdminHandlers = HttpApiBuilder.group(
  Api,
  "admin",
  Effect.fn(function*(handlers) {
    const settings = yield* InstanceSettings
    const sql = yield* SqlClient.SqlClient
    const auth = yield* Auth
    const invites = yield* Invites

    const ai = yield* AiAdmin
    /** Runs an AI change as the admin, then answers with the instance's AI as it now stands. */
    const withAi = <E>(effect: Effect.Effect<void, E>) => requireAdmin.pipe(Effect.andThen(effect), Effect.andThen(ai.instance))

    const config = yield* AppConfig
    const address = yield* Address
    const current = Effect.gen(function*() {
      const data = yield* settings.get
      const update = yield* availableUpdate.pipe(Effect.provideService(InstanceSettings, settings), Effect.provideService(SqlClient.SqlClient, sql), Effect.provideService(AppConfig, config))
      return { ...data, update, version: config.version, automaticUpdates: yield* automaticUpdates }
    })

    return handlers
      .handle("settings", () => Effect.andThen(requireAdmin, current))
      .handle("updateSettings", ({ payload }) =>
        requireAdmin.pipe(
          Effect.andThen(settings.update(payload)),
          // Turning the check on looks at once, so the admin sees an update without waiting a day.
          Effect.tap(() =>
            payload.updateCheck === true
              ? checkForUpdate().pipe(
                Effect.provideService(InstanceSettings, settings),
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.catchCause((cause) => Effect.logWarning("Couldn't check for a newer Aruvi", cause))
              )
              : Effect.void
          ),
          Effect.andThen(current)
        ))
      .handle("hosting", () => requireAdmin.pipe(Effect.andThen(hostingStatus), Effect.provideService(SqlClient.SqlClient, sql)))
      .handle("updateHosting", ({ payload }) =>
        requireAdmin.pipe(Effect.andThen(setPaidPlan(payload.paid)), Effect.andThen(hostingStatus), Effect.provideService(SqlClient.SqlClient, sql)))
      .handle("goBack", ({ payload }) => requireAdmin.pipe(Effect.andThen(goBack(payload.to)), Effect.provideService(SqlClient.SqlClient, sql)))
      .handle("users", () =>
        requireAdmin.pipe(
          Effect.andThen(sql`SELECT id, email, role, createdAt FROM user ORDER BY createdAt`),
          Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(UserRow))),
          Effect.map((rows) =>
            rows.map((row) => ({
              id: row.id,
              email: row.email,
              role: row.role === "admin" ? "admin" as const : "member" as const,
              createdAt: DateTime.toEpochMillis(DateTime.makeUnsafe(row.createdAt))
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
      .handle("createResetLink", ({ params }) =>
        Effect.gen(function*() {
          const admin = yield* requireAdmin
          // Someone at the admin's open browser mustn't be able to take the account over.
          if (params.id === admin.id) {
            return yield* new BadRequest({ message: "Reset your own password from the sign-in page." })
          }
          const [row] = yield* sql<{ id: string }>`SELECT id FROM user WHERE id = ${params.id}`.pipe(Effect.orDie)
          if (row === undefined) return yield* new NotFound({ message: "That account doesn't exist." })
          return { url: `${address.publicUrl}/reset?token=${yield* auth.createReset(params.id, "1 day")}` }
        }))
      .handle("invites", () => Effect.andThen(requireAdmin, invites.list))
      .handle("createInvite", () =>
        requireAdmin.pipe(
          Effect.flatMap((admin) => invites.create(admin.id)),
          Effect.map(({ invite, token }) => ({ invite, url: `${address.publicUrl}/signup?invite=${token}` }))
        ))
      .handle("revokeInvite", ({ params }) => Effect.andThen(requireAdmin, invites.revoke(params.id)))
      .handle("ai", () => withAi(Effect.void))
      .handle("setAi", ({ payload }) => withAi(ai.configure(payload)))
      .handle("clearAi", () => withAi(ai.clear))
      .handle("setAiJobs", ({ payload }) => withAi(Effect.gen(function*() {
        const { enabled, ...jobs } = payload
        yield* ai.setJobs(jobs)
        if (enabled !== undefined) yield* ai.setEnabled(enabled)
      })))
      .handle("backfillAi", () => withAi(ai.backfillAll))
  })
)
