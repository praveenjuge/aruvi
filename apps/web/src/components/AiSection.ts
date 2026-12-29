import { InstanceAi } from "@aruvi/api/domain/AiSettings"
import { Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Query, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { settingSwitch } from "./Controls.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { strings } from "../strings.ts"
import { exactTime } from "./Time.ts"

const t = strings.ai

const JobName = Schema.Literals(["summaries", "tags", "captions", "embeddings"])

class GetInstanceAi extends Query.Service<GetInstanceAi>()("aruvi/GetInstanceAi", {
  success: InstanceAi,
  staleTime: "10 seconds",
  reactivityKeys: () => ["ai"]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.admin.ai().pipe(Effect.orDie)
  }))
}

const AiMessage = UiSchema.TaggedEnum({
  Toggled: { on: Schema.Boolean },
  ToggledJob: { job: JobName, on: Schema.Boolean },
  ClickedBackfill: {},
  Finished: { failed: Schema.Boolean }
})

class ChangeAi extends Command.Service<ChangeAi>()("aruvi/ChangeAi", {
  args: {
    /** What to switch on or off, or nothing to catch up on older items. */
    jobs: Schema.NullOr(Schema.Record(Schema.String, Schema.Boolean))
  },
  success: AiMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    return ({ jobs }) =>
      (jobs === null ? api.admin.backfillAi() : api.admin.setAiJobs({ payload: jobs })).pipe(
        Effect.andThen(reactivity.invalidate(["ai"])),
        Effect.match({ onSuccess: () => AiMessage.Finished({ failed: false }), onFailure: () => AiMessage.Finished({ failed: true }) })
      )
  }))
}

/** AI for this Aruvi, which an admin switches on or off for everyone. */
export const AiSection = Html.component({
  name: "AiSection",
  model: Schema.Struct({ failed: Schema.Boolean }),
  message: AiMessage,
  queries: { instance: { query: GetInstanceAi, args: () => ({}) } }
}).make({
  init: () => ({ failed: false }),
  update: ($, message) =>
    AiMessage.match(message, {
      Toggled: ({ on }) => $.run(ChangeAi.make({ jobs: { enabled: on } })),
      ToggledJob: ({ job, on }) => $.run(ChangeAi.make({ jobs: { [job]: on } })),
      ClickedBackfill: () => $.run(ChangeAi.make({ jobs: null })),
      Finished: ({ failed }) => $.evolve({ failed })
    }),
  view: (h, model) => {
    const busy = h.isRunning(ChangeAi)
    const failure = (message: string) => h.p.class("notice", "error").attr("role", "alert").children(message)
    return h.section.class("card-section").attr("aria-labelledby", "ai-title").children(
      h.div.class("section-intro").children(
        h.h2.id("ai-title").children(t.title),
        h.p.class("setting-hint").children(t.hint)
      ),
      AsyncResult.match(h.queries.instance, {
        onInitial: () => h.p.class("muted").children(strings.loading),
        onFailure: () => failure(strings.errors.generic),
        onSuccess: ({ value: { enabled, pausedUntil, ...rest } }) => [
          h.div.class("stack").children(
            settingSwitch(h, { label: t.use, hint: t.useHint, checked: enabled, disabled: busy, onToggle: (on) => AiMessage.Toggled({ on }) }),
            enabled && pausedUntil !== null && h.p.class("notice").attr("role", "status").children(t.paused(exactTime(pausedUntil)))
          ),
          model.failed && failure(strings.errors.generic),
          enabled && jobsView(h, rest, busy)
        ]
      })
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(GetInstanceAi.layer, ChangeAi.layer).pipe(Layer.provide(ApiClient.layer))
  )
)

type View = Html.H<typeof AiMessage.Type>

const jobsView = (h: View, value: Pick<InstanceAi, "jobs" | "usage" | "pending">, busy: boolean) =>
  h.div.class("stack").children(
    h.h3.class("subhead").children(t.jobsTitle),
    (["summaries", "tags", "captions", "embeddings"] as const).map((job) =>
      settingSwitch(h, {
        label: t.jobs[job],
        checked: value.jobs[job],
        disabled: busy,
        onToggle: (on) => AiMessage.ToggledJob({ job, on })
      }).key(job)
    ),
    h.h3.class("subhead").children(t.usageTitle),
    value.usage.length === 0
      ? h.p.class("muted").children(t.noUsage)
      : h.table.class("table").children(
        h.thead(h.tr(h.th.attr("scope", "col").children(t.kind), h.th.attr("scope", "col").children(t.requests), h.th.attr("scope", "col").children(t.tokens))),
        h.tbody(value.usage.map((row) =>
          h.tr.key(row.kind).children(h.td(t.kinds[row.kind as keyof typeof t.kinds] ?? row.kind), h.td(row.requests.toLocaleString()), h.td(row.tokens.toLocaleString()))
        ))
      ),
    h.div.class("row-actions").children(
      h.span.class("muted", "grow").attr("aria-live", "polite").children(t.pending(value.pending)),
      h.button.class("button", "small").attr("type", "button").disabled(busy).on("click", AiMessage.ClickedBackfill()).children(t.backfill)
    )
  )
