import type { AiJobs, InstanceAi } from "@aruvi/api/domain/AiSettings"
import { Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { InstanceSettings } from "../account/InstanceSettings.ts"
import { Libraries } from "../account/Libraries.ts"
import { Usage } from "../account/Usage.ts"

/** Switching AI and its jobs on and off. The admin does this once for everyone. */
export class AiAdmin extends Context.Service<AiAdmin, {
  /** Whether AI is on, what it used in the last 30 days, and how much is waiting. */
  readonly instance: Effect.Effect<InstanceAi>
  /** Switches AI as a whole or its jobs. Switching anything on catches every library up. */
  readonly update: (patch: { readonly enabled?: boolean | undefined } & { readonly [K in keyof AiJobs]?: boolean | undefined }) => Effect.Effect<void>
  /** Has every library look for work it can do now, such as AI work for what was saved while AI was off. */
  readonly catchUpAll: Effect.Effect<void>
}>()("aruvi/AiAdmin") {
  static readonly layer = Layer.effect(
    AiAdmin,
    Effect.gen(function*() {
      const settings = yield* InstanceSettings
      const usage = yield* Usage
      const libraries = yield* Libraries
      const sql = yield* SqlClient.SqlClient

      // Someone who was added but hasn't joined has no library yet.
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
        if ((Object.keys(after.aiJobs) as Array<keyof AiJobs>).some((key) => runs(key, after) && !runs(key, before))) yield* catchUpAll
      })

      return AiAdmin.of({ instance, update, catchUpAll })
    })
  )
}
