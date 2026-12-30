import { ActiveSession } from "@aruvi/api/AccountApi"
import { Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Query, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { icon } from "../../components/Icons.ts"
import { timeView } from "../../components/Time.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { strings } from "../../strings.ts"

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

const SessionsMessage = UiSchema.TaggedEnum({
  ClickedSignOut: { id: Schema.String },
  ClickedSignOutOthers: {}
})

const sessionRow = (h: Html.H<typeof SessionsMessage.Type>, session: ActiveSession, busy: boolean) =>
  h.li.key(session.id).class("plain-row").children(
    h.span.class("row-icon").children(icon(h, "monitor")),
    h.span.class("setting-text").attr("title", session.ipAddress ?? "").children(
      h.span.class("setting-title").children(session.device),
      h.span.class("setting-hint").children(
        session.current ? t.thisDevice : h.span(t.lastActive, " ", timeView(h, session.lastActiveAt))
      )
    ),
    !session.current &&
      h.button.class("button", "small", "danger").attrs({ type: "button", "aria-label": t.signOutDevice(session.device) })
        .disabled(busy).on("click", SessionsMessage.ClickedSignOut({ id: session.id })).children(t.signOut)
  )

/** The browsers signed in to the account, each with a way to sign it out. */
export const SessionsSection = Html.component({
  name: "SessionsSection",
  model: Schema.Null,
  message: SessionsMessage,
  queries: { sessions: { query: ListSessions, args: () => ({}) } }
}).make({
  init: () => null,
  update: {
    ClickedSignOut: ($, { id }) => $.run(SignOutSession.make({ id })),
    ClickedSignOutOthers: ($) => $.run(SignOutOthers.make({}))
  },
  view: (h) => {
    const busy = h.isRunning(SignOutSession) || h.isRunning(SignOutOthers)
    return h.section.class("card-section").attr("aria-labelledby", "sessions-title").children(
      h.div.class("section-intro").children(h.h2.id("sessions-title").children(t.sessions), h.p.class("setting-hint").children(t.sessionsHint)),
      AsyncResult.match(h.queries.sessions, {
        onInitial: () => h.p.class("muted").children(strings.loading),
        onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
        onSuccess: ({ value }) => h.ul.class("plain-list").children(value.map((session) => sessionRow(h, session, busy)))
      }),
      AsyncResult.isSuccess(h.queries.sessions) && h.queries.sessions.value.length > 1 &&
        h.button.class("button", "small").attr("type", "button").disabled(busy)
          .on("click", SessionsMessage.ClickedSignOutOthers()).children(icon(h, "logOut"), t.signOutOthers)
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
