import { Hosting, RestoreTo } from "@aruvi/api/domain/Hosting"
import { Clock, Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Query, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import { confirmDialog, settingSwitch } from "../../components/Controls.ts"
import { icon } from "../../components/Icons.ts"
import { SelectMenu } from "../../components/SelectMenu.ts"
import { sizeText } from "../../components/Size.ts"
import { exactTime } from "../../components/Time.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { strings } from "../../strings.ts"

const t = strings.hosting
const number = new Intl.NumberFormat(document.documentElement.lang || "en")
const HOUR = 3_600_000

class GetHosting extends Query.Service<GetHosting>()("aruvi/GetHosting", {
  success: Schema.Struct({ now: Schema.Finite, hosting: Hosting }),
  staleTime: "10 seconds",
  reactivityKeys: () => ["hosting"]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => Effect.all({ now: Clock.currentTimeMillis, hosting: api.admin.hosting() }).pipe(Effect.orDie)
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
  ToggledPaid: { on: Schema.Boolean },
  PickedTime: { value: Schema.String },
  ClickedGoBack: {},
  CancelledGoBack: {},
  ConfirmedGoBack: { to: RestoreTo },
  FailedGoBack: {}
})

class GoBack extends Command.Service<GoBack>()("aruvi/GoBack", { args: { to: RestoreTo }, success: HostingMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ to }) =>
      api.admin.goBack({ payload: { to } }).pipe(
        // Aruvi starts again meanwhile. Everything on this page may be different after it.
        Effect.andThen(Effect.sleep("3 seconds")),
        Effect.andThen(Effect.sync(() => globalThis.location.reload())),
        Effect.andThen(Effect.never),
        Effect.catch((error) => Effect.as(changes.notify("message" in error ? error.message : strings.errors.generic, "error"), HostingMessage.FailedGoBack()))
      )
  }))
}

/** The times on offer, the likeliest first. */
const choices = ({ restore }: Hosting, now: number) => [
  ...restore.wentBackAt === null ? [] : [{ value: "undo", label: t.undo(exactTime(restore.wentBackAt)) }],
  ...[{ ago: HOUR, label: t.hourAgo }, { ago: 24 * HOUR, label: t.dayAgo }, { ago: 7 * 24 * HOUR, label: t.weekAgo }]
    .filter(({ ago }) => now - ago >= restore.from)
    .map(({ ago, label }) => ({ value: `${now - ago}`, label })),
  ...restore.updates.toReversed().slice(0, 3).map(({ at, version }) => ({ value: `${at}`, label: t.beforeUpdate(version, exactTime(at)) }))
]

/** What this Aruvi uses of its Cloudflare account, and going back in time. */
export const HostingSection = Html.component({
  name: "HostingSection",
  model: Schema.Struct({ picked: Schema.NullOr(Schema.String), confirming: Schema.Boolean }),
  message: HostingMessage,
  queries: { hosting: { query: GetHosting, args: () => ({}) } }
}).make({
  init: () => ({ picked: null, confirming: false }),
  update: {
    ToggledPaid: ($, { on }) => $.run(SetPaid.make({ paid: on })),
    PickedTime: ($, { value }) => $.evolve({ picked: value }),
    ClickedGoBack: ($) => $.evolve({ confirming: true }),
    CancelledGoBack: ($) => $.evolve({ confirming: false }),
    ConfirmedGoBack: ($, { to }) => $.run(GoBack.make({ to })),
    FailedGoBack: ($) => $.evolve({ confirming: false })
  },
  view: (h, model) => {
    if (!AsyncResult.isSuccess(h.queries.hosting)) return h.section.attr("hidden", "")
    const { hosting, now } = h.queries.hosting.value
    const { paid } = hosting
    const going = h.isRunning(GoBack)
    const times = choices(hosting, now)
    const picked = times.find(({ value }) => value === model.picked) ?? times[0]
    const row = (label: string, value: string) => h.tr(h.th.attr("scope", "row").children(label), h.td.children(value))
    return h.section.class("card-section").attr("aria-labelledby", "hosting-title").children(
      h.div.class("section-intro").children(h.h2.id("hosting-title").children(t.title), h.p.class("setting-hint").children(t.hint)),
      h.div.class("table-wrap").children(h.table.class("table").children(h.tbody(
        row(t.database, t.of(sizeText(hosting.database.used), sizeText(hosting.database.limit))),
        row(t.files, t.of(sizeText(hosting.files.used), sizeText(hosting.files.limit))),
        row(t.writes, paid ? number.format(hosting.writes.used) : t.of(number.format(hosting.writes.used), number.format(hosting.writes.limit))),
        row(t.ai, t.about(t.of(number.format(hosting.ai.used), number.format(hosting.ai.limit)))),
        row(t.backup, hosting.backedUpAt === null ? t.noBackup : exactTime(hosting.backedUpAt))
      ))),
      h.p.class("setting-hint").children(t.resets(exactTime(hosting.resetsAt))),
      h.div.class("setting-rows").children(
        settingSwitch(h, { label: t.paid, hint: t.paidHint, checked: paid, disabled: h.isRunning(SetPaid), onToggle: (on) => HostingMessage.ToggledPaid({ on }) }),
        h.div.class("setting-row").children(
          h.div.class("setting-text").children(
            h.span.class("setting-title").children(t.goBack),
            h.span.class("setting-hint").children(picked === undefined ? t.goBackLater : t.goBackHint)
          ),
          picked !== undefined && h.div.class("row-actions").children(
            SelectMenu(h, {
              key: "time",
              props: { label: t.goBackTo, hideLabel: true, value: picked.value, items: times },
              onEmit: { Picked: ({ value }) => HostingMessage.PickedTime({ value }) }
            }),
            confirmDialog(h, {
              key: "go-back",
              open: model.confirming,
              trigger: h.button.class("button", "small").children(icon(h, "undo"), t.goBackButton),
              title: t.goBackTitle(picked.label),
              description: t.goBackDescription,
              cancelLabel: strings.admin.cancel,
              onOpen: HostingMessage.ClickedGoBack(),
              onClose: HostingMessage.CancelledGoBack(),
              confirm: Button(h, {
                element: h.button.class("button", "danger"),
                props: { disabled: going, focusableWhenDisabled: true },
                onPress: HostingMessage.ConfirmedGoBack({ to: picked.value === "undo" ? "undo" : Number(picked.value) })
              }).children(going ? t.goingBack : t.goBackButton)
            })
          )
        )
      )
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(GetHosting.layer, SetPaid.layer, GoBack.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)
