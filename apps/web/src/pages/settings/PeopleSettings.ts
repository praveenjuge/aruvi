import { AdminUser } from "@aruvi/api/AdminApi"
import { Limits } from "@aruvi/api/domain/Limits"
import { Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Query, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import { confirmDialog, settingSwitch } from "../../components/Controls.ts"
import { RowMenu } from "../../components/RowMenu.ts"
import { SelectMenu } from "../../components/SelectMenu.ts"
import { sizeText } from "../../components/Size.ts"
import { dayOf } from "../../components/Time.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { strings } from "../../strings.ts"
import { loaded, settingRow, settingsPage, settingsSection } from "./Parts.ts"

const t = strings.admin
const l = strings.limits
const GB = 1_000_000_000
const number = new Intl.NumberFormat(document.documentElement.lang || "en")

class ListUsers extends Query.Service<ListUsers>()("aruvi/ListUsers", {
  success: Schema.Array(AdminUser),
  staleTime: "1 minute",
  reactivityKeys: () => ["admin"]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.admin.users().pipe(Effect.orDie)
  }))
}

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

const PeopleMessage = UiSchema.TaggedEnum({
  PickedLimits: { limits: Limits },
  ClickedDelete: { id: Schema.String, email: Schema.String },
  CancelledDelete: {},
  ConfirmedDelete: {},
  FinishedDelete: {}
})
type H = Html.H<typeof PeopleMessage.Type>

class DeleteUser extends Command.Service<DeleteUser>()("aruvi/DeleteUser", {
  args: { id: Schema.String, email: Schema.String },
  success: PeopleMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ id, email }) =>
      api.admin.deleteUser({ params: { id } }).pipe(
        Effect.andThen(reactivity.invalidate(["admin"])),
        Effect.andThen(changes.notify(t.deleted(email))),
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.as(PeopleMessage.FinishedDelete())
      )
  }))
}

export const PeopleSettings = Html.component({
  name: "PeopleSettings",
  model: Schema.Struct({
    confirming: Schema.Boolean,
    deleting: Schema.Boolean,
    person: Schema.Struct({ id: Schema.String, email: Schema.String })
  }),
  message: PeopleMessage,
  queries: {
    users: { query: ListUsers, args: () => ({}) },
    limits: { query: GetLimits, args: () => ({}) }
  }
}).make({
  init: () => ({ confirming: false, deleting: false, person: { id: "", email: "" } }),
  update: {
    PickedLimits: ($, { limits }) => $.run(SetLimits.make({ limits })),
    ClickedDelete: ($, { id, email }) => $.evolve({ confirming: true, person: { id, email } }),
    CancelledDelete: ($) => $.model.deleting ? $.model : $.evolve({ confirming: false }),
    ConfirmedDelete: ($) => $.model.deleting ? $.model : $.evolve({ deleting: true }).run(DeleteUser.make($.model.person)),
    FinishedDelete: ($) => $.evolve({ confirming: false, deleting: false })
  },
  view: (h, model) => {
    const limits = AsyncResult.isSuccess(h.queries.limits) ? h.queries.limits.value : undefined
    return settingsPage(
      h,
      "people",
      null,
      limits !== undefined && settingsSection(
        h,
        { id: "registration", label: l.join },
        h.div.class("settings-card").children(settingSwitch(h, {
          label: l.join,
          hint: limits.signup === "open" ? l.joinOpenHint : l.joinHint,
          checked: limits.signup === "open",
          onToggle: (on) => PeopleMessage.PickedLimits({ limits: { ...limits, signup: on ? "open" : "closed" } })
        }))
      ),
      settingsSection(h, { id: "users-title", title: t.users }, loaded(h, h.queries.users, (users) => accounts(h, users))),
      limits !== undefined && limitsSection(h, limits),
      confirmDialog(h, {
        key: "delete-user",
        open: model.confirming,
        title: t.deleteTitle(model.person.email),
        description: t.deleteDescription,
        cancelLabel: strings.cancel,
        onClose: PeopleMessage.CancelledDelete(),
        confirm: Button(h, {
          element: h.button.class("button", "danger"),
          props: { disabled: model.deleting, focusableWhenDisabled: true },
          onPress: PeopleMessage.ConfirmedDelete()
        }).children(t.confirmDeleteButton)
      })
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(ListUsers.layer, GetLimits.layer, SetLimits.layer, DeleteUser.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)

const accounts = (h: H, users: ReadonlyArray<typeof AdminUser.Type>) =>
  h.div.class("settings-card").children(h.table.class("table").children(
    h.thead(h.tr(
      h.th.attr("scope", "col").children(strings.auth.email),
      h.th.class("number", "not-on-phone").attr("scope", "col").children(t.files),
      h.th.class("number", "not-on-phone").attr("scope", "col").children(t.aiToday),
      h.th.class("not-on-phone").attr("scope", "col").children(t.joined),
      h.td.class("menu-cell")
    )),
    h.tbody(users.map(({ id, email, role, filesBytes, aiToday, createdAt }) =>
      h.tr.key(id).children(
        h.th.attr("scope", "row").children(
          h.span.class("setting-title").children(email, role === "admin" && h.span.class("pill").children(t.adminRole)),
          h.span.class("setting-hint", "on-phone").children(
            `${t.files} ${sizeText(filesBytes)} · ${t.aiToday} ${number.format(aiToday)} · ${t.joined} ${dayOf(createdAt)}`
          )
        ),
        h.td.class("number", "not-on-phone").children(sizeText(filesBytes)),
        h.td.class("number", "not-on-phone").children(number.format(aiToday)),
        h.td.class("not-on-phone").children(dayOf(createdAt)),
        h.td.class("menu-cell").children(role !== "admin" && RowMenu(h, {
          key: `more-${id}`,
          props: { label: strings.settings.more(email), groups: [{ items: [{ value: "delete", label: t.delete, icon: "trash", danger: true }] }] },
          onEmit: { Picked: () => PeopleMessage.ClickedDelete({ id, email }) }
        }))
      )
    ))
  ))

const NONE = "none"

const choices = (amounts: ReadonlyArray<number>, current: number | null, label: (amount: number) => string) =>
  [...new Set([...amounts, ...current === null ? [] : [current]])].sort((a, b) => a - b).map((amount) => ({ value: `${amount}`, label: label(amount) }))

const limitsSection = (h: H, limits: Limits) => {
  const { aiLimit, filesLimit } = limits
  const none = { value: NONE, label: l.none }
  const amount = (value: string) => value === NONE ? null : Number(value)
  const row = (title: string, hint: string, value: number | null, items: ReadonlyArray<{ value: string; label: string }>, change: (value: string) => Partial<Limits>) =>
    settingRow(
      h,
      { title, hint },
      SelectMenu(h, {
        key: title,
        props: { label: title, hideLabel: true, value: value === null ? NONE : `${value}`, items: [none, ...items] },
        onEmit: { Picked: (picked) => PeopleMessage.PickedLimits({ limits: { ...limits, ...change(picked.value) } }) }
      })
    )
  return settingsSection(
    h,
    { id: "limits-title", title: l.title, hint: l.hint },
    h.div.class("settings-card").children(
      row(l.files, l.filesHint, filesLimit, choices([0.5 * GB, GB, 2 * GB, 5 * GB, 10 * GB, 50 * GB, 100 * GB], filesLimit, sizeText), (value) => ({
        filesLimit: amount(value)
      })),
      row(l.ai, l.aiHint, aiLimit, choices([250, 500, 1000, 2500, 5000, 10_000], aiLimit, (units) => l.aiADay(number.format(units))), (value) => ({
        aiLimit: amount(value)
      }))
    )
  )
}
