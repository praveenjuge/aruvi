import type { AiJobs, InstanceAi } from "@aruvi/api/domain/AiSettings"
import { Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { InstanceSettings } from "../account/InstanceSettings.ts"
import { Libraries } from "../account/Libraries.ts"
import { Usage } from "../account/Usage.ts"

export class AiAdmin extends Context.Service<AiAdmin, {
  readonly instance: Effect.Effect<InstanceAi>
  readonly update: (patch: { readonly enabled?: boolean | undefined } & { readonly [K in keyof AiJobs]?: boolean | undefined }) => Effect.Effect<void>
  readonly catchUpAll: Effect.Effect<void>
}>()("aruvi/AiAdmin") {
  static readonly layer = Layer.effect(
    AiAdmin,
    Effect.gen(function*() {
      const settings = yield* InstanceSettings
      const usage = yield* Usage
      const libraries = yield* Libraries
      const sql = yield* SqlClient.SqlClient

      const catchUpAll = sql<{ id: string }>`SELECT DISTINCT userId AS id FROM account`.pipe(
        Effect.orDie,
        Effect.flatMap(Effect.forEach(({ id }) => libraries.catchUp(id), { concurrency: 10, discard: true }))
      )

      const instance = Effect.gen(function*() {
        const { ai, aiJobs } = yield* settings.get
        const total = yield* usage.total
        return { enabled: ai, pausedUntil: total.aiPausedUntil, jobs: aiJobs, usage: total.ai, pending: total.aiPending } satisfies InstanceAi
      })

      const update = Effect.fn("AiAdmin.update")(function*({ enabled, ...jobs }: Parameters<AiAdmin["Service"]["update"]>[0]) {
        const before = yield* settings.get
        const patch = Object.fromEntries(Object.entries(jobs).filter(([, value]) => value !== undefined)) as Partial<AiJobs>
        const after = yield* settings.update({ ai: enabled ?? before.ai, aiJobs: { ...before.aiJobs, ...patch } })
        const runs = (key: keyof AiJobs, { ai, aiJobs }: typeof after) => ai && aiJobs[key]
        if ((Object.keys(after.aiJobs) as Array<keyof AiJobs>).some((key) => runs(key, after) !== runs(key, before))) yield* catchUpAll
      })

      return AiAdmin.of({ instance, update, catchUpAll })
    })
  )
}
