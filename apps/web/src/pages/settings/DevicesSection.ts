import { ActiveSession } from "@aruvi/api/AccountApi"
import { Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Query, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { browserBrand } from "../../components/Brands.ts"
import { timeView } from "../../components/Time.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { strings } from "../../strings.ts"
import { loaded, settingItem, settingsSection } from "./Parts.ts"

const t = strings.settings

class ListSessions extends Query.Service<ListSessions>()("aruvi/ListSessions", {
  success: Schema.Array(ActiveSession),
  staleTime: "30 seconds",
  reactivityKeys: () => ["sessions"]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.account.sessions().pipe(Effect.orDie)
  }))
}

class SignOutSession extends Command.Service<SignOutSession>()("aruvi/SignOutSession", {
  args: { id: Schema.String }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ id }) =>
      api.account.signOutSession({ params: { id } }).pipe(
        Effect.andThen(changes.notify(t.signedOut)),
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.ensuring(reactivity.invalidate(["sessions"]))
      )
  }))
}

class SignOutOthers extends Command.Service<SignOutOthers>()("aruvi/SignOutOthers", {}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return () =>
      api.account.signOutOtherSessions().pipe(
        Effect.flatMap(({ count }) => changes.notify(t.signedOutOthers(count))),
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.ensuring(reactivity.invalidate(["sessions"]))
      )
  }))
}

const DevicesMessage = UiSchema.TaggedEnum({
  ClickedSignOut: { id: Schema.String },
  ClickedSignOutOthers: {}
})

const isPhone = (device: string) => /iPhone|iPad|Android/.test(device)

const deviceRow = (h: Html.H<typeof DevicesMessage.Type>, session: ActiveSession, busy: boolean) =>
  settingItem(
    h,
    session.id,
    {
      icon: isPhone(session.device) ? "smartphone" : "laptop",
      brand: browserBrand(session.device),
      title: h.span.attr("title", session.ipAddress ?? "").children(session.device),
      ...(session.current
        ? { tag: h.span.class("pill", "accent").children(t.thisDevice) }
        : { hint: [t.lastActive, " ", timeView(h, session.lastActiveAt)] })
    },
    !session.current &&
      h.button.class("button").attrs({ type: "button", "aria-label": t.signOutDevice(session.device) })
        .disabled(busy).on("click", DevicesMessage.ClickedSignOut({ id: session.id })).children(t.signOut)
  )

export const DevicesSection = Html.component({
  name: "DevicesSection",
  model: Schema.Null,
  message: DevicesMessage,
  queries: { sessions: { query: ListSessions, args: () => ({}) } }
}).make({
  init: () => null,
  update: {
    ClickedSignOut: ($, { id }) => $.run(SignOutSession.make({ id })),
    ClickedSignOutOthers: ($) => $.run(SignOutOthers.make({}))
  },
  view: (h) => {
    const busy = h.isRunning(SignOutSession) || h.isRunning(SignOutOthers)
    const others = AsyncResult.isSuccess(h.queries.sessions) && h.queries.sessions.value.length > 1
    return settingsSection(
      h,
      {
        id: "devices-title",
        title: t.devices,
        hint: t.devicesHint,
        action: others && h.button.class("button").attr("type", "button").disabled(busy)
          .on("click", DevicesMessage.ClickedSignOutOthers()).children(t.signOutOthers)
      },
      loaded(h, h.queries.sessions, (sessions) =>
        h.ul.class("settings-card").children(sessions.map((session) => deviceRow(h, session, busy))))
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(ListSessions.layer, SignOutSession.layer, SignOutOthers.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)
