import { Hosting } from "@aruvi/api/domain/Hosting"
import { Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Query, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { settingSwitch } from "../../components/Controls.ts"
import { sizeText } from "../../components/Size.ts"
import { exactTime } from "../../components/Time.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { strings } from "../../strings.ts"

const t = strings.hosting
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

const HostingMessage = UiSchema.TaggedEnum({
  ToggledPaid: { on: Schema.Boolean }
})

/** What this Aruvi uses of its Cloudflare account. */
export const HostingSection = Html.component({
  name: "HostingSection",
  model: Schema.Struct({}),
  message: HostingMessage,
  queries: { hosting: { query: GetHosting, args: () => ({}) } }
}).make({
  init: () => ({}),
  update: {
    ToggledPaid: ($, { on }) => $.run(SetPaid.make({ paid: on }))
  },
  view: (h) => {
    if (!AsyncResult.isSuccess(h.queries.hosting)) return h.section.attr("hidden", "")
    const hosting = h.queries.hosting.value
    const { paid } = hosting
    const row = (label: string, value: string) => h.tr(h.th.attr("scope", "row").children(label), h.td.children(value))
    return h.section.class("card-section").attr("aria-labelledby", "hosting-title").children(
      h.div.class("section-intro").children(h.h2.id("hosting-title").children(t.title), h.p.class("setting-hint").children(t.hint)),
      h.div.class("table-wrap").children(h.table.class("table").children(h.tbody(
        row(t.database, hosting.database.limit === null ? sizeText(hosting.database.used) : t.of(sizeText(hosting.database.used), sizeText(hosting.database.limit))),
        row(t.files, t.of(sizeText(hosting.files.used), sizeText(hosting.files.limit))),
        row(t.writes, paid ? number.format(hosting.writes.used) : t.of(number.format(hosting.writes.used), number.format(hosting.writes.limit))),
        row(t.ai, t.about(t.of(number.format(hosting.ai.used), number.format(hosting.ai.limit)))),
        row(t.backup, hosting.backedUpAt === null ? t.noBackup : exactTime(hosting.backedUpAt))
      ))),
      h.p.class("setting-hint").children(t.resets(exactTime(hosting.resetsAt))),
      h.div.class("setting-rows").children(
        settingSwitch(h, { label: t.paid, hint: t.paidHint, checked: paid, disabled: h.isRunning(SetPaid), onToggle: (on) => HostingMessage.ToggledPaid({ on }) })
      )
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(GetHosting.layer, SetPaid.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)
