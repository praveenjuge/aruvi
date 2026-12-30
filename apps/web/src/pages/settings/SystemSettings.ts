import type { AdminSettings } from "@aruvi/api/AdminApi"
import { InstanceAi } from "@aruvi/api/domain/AiSettings"
import { Hosting } from "@aruvi/api/domain/Hosting"
import { Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Query, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { settingSwitch } from "../../components/Controls.ts"
import { icon } from "../../components/Icons.ts"
import { sizeText } from "../../components/Size.ts"
import { clockTime, exactTime, timeView } from "../../components/Time.ts"
import { GetAdminSettings } from "../../services/AdminSettings.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { strings } from "../../strings.ts"
import { loaded, settingRow, settingsPage, settingsSection } from "./Parts.ts"

const t = strings.admin
const u = strings.hosting
const a = strings.ai
const number = new Intl.NumberFormat(document.documentElement.lang || "en")

class GetHosting extends Query.Service<GetHosting>()("aruvi/GetHosting", {
  success: Hosting,
  staleTime: "10 seconds",
  reactivityKeys: () => ["hosting"]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.admin.hosting().pipe(Effect.orDie)
  }))
}

class SetPaid extends Command.Service<SetPaid>()("aruvi/SetPaid", { args: { paid: Schema.Boolean } }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ paid }) =>
      api.admin.updateHosting({ payload: { paid } }).pipe(
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.andThen(reactivity.invalidate(["hosting"]))
      )
  }))
}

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

/** Turns parts of AI on or off. With nothing to change, it sends the items AI missed. */
class ChangeAi extends Command.Service<ChangeAi>()("aruvi/ChangeAi", {
  args: { jobs: Schema.NullOr(Schema.Record(Schema.String, Schema.Boolean)) }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ jobs }) =>
      (jobs === null ? api.admin.backfillAi() : api.admin.setAiJobs({ payload: jobs })).pipe(
        Effect.asVoid,
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.ensuring(reactivity.invalidate(["ai"]))
      )
  }))
}

const SystemMessage = UiSchema.TaggedEnum({
  ToggledPaid: { on: Schema.Boolean },
  ToggledAi: { part: Schema.Literals(["enabled", "summaries", "tags", "captions", "embeddings"]), on: Schema.Boolean },
  ClickedCatchUp: {}
})
type H = Html.H<typeof SystemMessage.Type>

export const SystemSettings = Html.component({
  name: "SystemSettings",
  model: Schema.Null,
  message: SystemMessage,
  queries: {
    settings: { query: GetAdminSettings, args: () => ({}) },
    hosting: { query: GetHosting, args: () => ({}) },
    ai: { query: GetInstanceAi, args: () => ({}) }
  }
}).make({
  init: () => null,
  update: {
    ToggledPaid: ($, { on }) => $.run(SetPaid.make({ paid: on })),
    ToggledAi: ($, { part, on }) => $.run(ChangeAi.make({ jobs: { [part]: on } })),
    ClickedCatchUp: ($) => $.run(ChangeAi.make({ jobs: null }))
  },
  view: (h) => {
    const { settings, hosting, ai } = h.queries
    const used = AsyncResult.isSuccess(hosting) ? hosting.value : undefined
    return settingsPage(
      h,
      "system",
      null,
      settingsSection(h, { id: "version", label: strings.appName }, loaded(h, settings, (value) => versionCard(h, value, used))),
      settingsSection(
        h,
        { id: "usage-title", title: u.title, hint: used && u.resets(clockTime(used.resetsAt)) },
        loaded(h, hosting, (value) => usageCard(h, value, h.isRunning(SetPaid)))
      ),
      settingsSection(h, { id: "ai-title", title: a.title, hint: a.hint }, loaded(h, ai, (value) => aiCard(h, value, h.isRunning(ChangeAi))))
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(GetAdminSettings.layer, GetHosting.layer, SetPaid.layer, GetInstanceAi.layer, ChangeAi.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)

const versionCard = (h: H, { version, automaticUpdates }: typeof AdminSettings.Type, hosting: Hosting | undefined) =>
  h.div.class("settings-card").children(
    settingRow(h, {
      icon: "cloud",
      brand: "cloudflare",
      title: t.version(version),
      ...(hosting === undefined ? {} : { hint: hosting.backedUpAt === null ? t.noBackup : [t.backedUp, " ", timeView(h, hosting.backedUpAt)] })
    }),
    automaticUpdates !== null && settingRow(
      h,
      {
        title: automaticUpdates.on ? t.automaticOn : t.automatic,
        hint: automaticUpdates.on ? t.automaticOnHint : t.automaticHint,
        wide: true
      },
      h.a.class("button", !automaticUpdates.on && "primary").attrs({ href: automaticUpdates.url, target: "_blank", rel: "noopener noreferrer" })
        .children(icon(h, "externalLink"), automaticUpdates.on ? t.updateNow : t.automaticTurnOn)
    )
  )

const meter = (h: H, label: string, { used, limit }: { readonly used: number; readonly limit: number | null }, text: (amount: number) => string, about = false) => {
  const amount = about ? u.about(text(used)) : text(used)
  return h.div.class("meter").children(
    h.dt(label),
    h.dd(limit === null ? amount : u.of(amount, text(limit))),
    limit !== null && h.dd.class("meter-bar").attr("aria-hidden", "true").children(
      h.span.class(used >= limit && "full").style({ width: `${Math.min(100, (used / limit) * 100)}%` })
    )
  )
}

const countText = (n: number) => number.format(n)

const usageCard = (h: H, { files, database, writes, ai, paid }: Hosting, busy: boolean) =>
  h.div.class("settings-card").children(
    h.dl.class("setting-block", "columns").children(
      meter(h, u.files, files, sizeText),
      meter(h, u.database, database, sizeText),
      meter(h, u.writes, paid ? { used: writes.used, limit: null } : writes, countText),
      meter(h, u.ai, ai, countText, ai.used > 0)
    ),
    settingSwitch(h, { label: u.paid, hint: u.paidHint, checked: paid, disabled: busy, onToggle: (on) => SystemMessage.ToggledPaid({ on }) })
  )

const aiCard = (h: H, { enabled, pausedUntil, jobs, usage, pending }: InstanceAi, busy: boolean) =>
  h.div.class("settings-card").children(
    settingSwitch(h, { label: a.use, hint: a.useHint, checked: enabled, disabled: busy, onToggle: (on) => SystemMessage.ToggledAi({ part: "enabled", on }) }),
    enabled && pausedUntil !== null && h.div.class("setting-block").children(h.p.class("notice").attr("role", "status").children(a.paused(exactTime(pausedUntil)))),
    enabled && h.div.class("setting-block", "columns", "switches").children(
      (["summaries", "tags", "captions", "embeddings"] as const).map((job) =>
        settingSwitch(h, { label: a.jobs[job], checked: jobs[job], disabled: busy, onToggle: (on) => SystemMessage.ToggledAi({ part: job, on }) }).key(job)
      )
    ),
    enabled && settingRow(
      h,
      { title: a.older, hint: h.span.attr("aria-live", "polite").children(`${a.pending(pending)} ${a.done(usage.reduce((sum, { requests }) => sum + requests, 0))}`) },
      h.button.class("button").attr("type", "button").disabled(busy).on("click", SystemMessage.ClickedCatchUp()).children(a.backfill)
    )
  )
