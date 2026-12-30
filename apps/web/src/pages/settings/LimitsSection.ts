import { Limits } from "@aruvi/api/domain/Limits"
import { Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Query, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { settingSwitch } from "../../components/Controls.ts"
import { SelectMenu } from "../../components/SelectMenu.ts"
import { sizeText } from "../../components/Size.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { strings } from "../../strings.ts"

const t = strings.limits
const GB = 1_000_000_000
const number = new Intl.NumberFormat(document.documentElement.lang || "en")

class GetLimits extends Query.Service<GetLimits>()("aruvi/GetLimits", {
  success: Limits,
  staleTime: "1 minute",
  reactivityKeys: () => ["limits"]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.admin.limits().pipe(Effect.orDie)
  }))
}

class SetLimits extends Command.Service<SetLimits>()("aruvi/SetLimits", { args: { limits: Limits } }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ limits }) =>
      api.admin.setLimits({ payload: limits }).pipe(
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.andThen(reactivity.invalidate(["limits"]))
      )
  }))
}

const LimitsMessage = UiSchema.TaggedEnum({
  Picked: { limits: Limits }
})

const NONE = "none"

/** The amounts on offer, with the one that's set among them even if it came from elsewhere. */
const choices = (amounts: ReadonlyArray<number>, current: number | null, label: (amount: number) => string) =>
  [...new Set([...amounts, ...current === null ? [] : [current]])].sort((a, b) => a - b).map((amount) => ({ value: `${amount}`, label: label(amount) }))

/** Whether anyone can register, and what each person may use. */
export const LimitsSection = Html.component({
  name: "LimitsSection",
  model: Schema.Null,
  message: LimitsMessage,
  queries: { limits: { query: GetLimits, args: () => ({}) } }
}).make({
  init: () => null,
  update: {
    Picked: ($, { limits }) => $.run(SetLimits.make({ limits }))
  },
  view: (h) => {
    if (!AsyncResult.isSuccess(h.queries.limits)) return h.section.attr("hidden", "")
    const limits = h.queries.limits.value
    const { accountLimit, aiLimit, filesLimit, signup } = limits
    const row = (key: string, text: { readonly title: string; readonly hint: string }, value: string, items: ReadonlyArray<{ value: string; label: string }>, change: (value: string) => Partial<Limits>) =>
      h.div.class("setting-row").children(
        h.div.class("setting-text").children(h.span.class("setting-title").children(text.title), h.span.class("setting-hint").children(text.hint)),
        SelectMenu(h, {
          key,
          props: { label: text.title, hideLabel: true, value, items },
          onEmit: { Picked: (picked) => LimitsMessage.Picked({ limits: { ...limits, ...change(picked.value) } }) }
        })
      )
    const none = { value: NONE, label: t.none }
    const amount = (value: string) => value === NONE ? null : Number(value)
    return h.section.class("card-section").attr("aria-labelledby", "limits-title").children(
      h.div.class("section-intro").children(h.h2.id("limits-title").children(t.title), h.p.class("setting-hint").children(t.hint)),
      h.div.class("setting-rows").children(
        settingSwitch(h, {
          label: t.join,
          hint: signup === "open" ? t.joinOpenHint : t.joinHint,
          checked: signup === "open",
          onToggle: (on) => LimitsMessage.Picked({ limits: { ...limits, signup: on ? "open" : "closed" } })
        }),
        signup === "open" && row(
          "accounts",
          { title: t.most, hint: t.mostHint },
          `${accountLimit}`,
          choices([10, 25, 50, 100, 250, 500, 1000], accountLimit, (people) => number.format(people)),
          (value) => ({ accountLimit: Number(value) })
        ),
        row(
          "files",
          { title: t.files, hint: t.filesHint },
          filesLimit === null ? NONE : `${filesLimit}`,
          [none, ...choices([0.5 * GB, GB, 2 * GB, 5 * GB, 10 * GB, 50 * GB, 100 * GB], filesLimit, sizeText)],
          (value) => ({ filesLimit: amount(value) })
        ),
        row(
          "ai",
          { title: t.ai, hint: t.aiHint },
          aiLimit === null ? NONE : `${aiLimit}`,
          [none, ...choices([250, 500, 1000, 2500, 5000, 10_000], aiLimit, (units) => t.aiADay(number.format(units)))],
          (value) => ({ aiLimit: amount(value) })
        )
      )
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(GetLimits.layer, SetLimits.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)
