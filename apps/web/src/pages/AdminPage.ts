import { AdminSettings, AdminUser } from "@aruvi/core/api/AdminApi"
import { Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Head, Query, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { AiSection } from "../components/AiSetup.ts"
import { icon } from "../components/Icons.ts"
import { exactTime } from "../components/Time.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import { strings } from "../strings.ts"

const t = strings.admin

class GetAdminSettings extends Query.Service<GetAdminSettings>()("aruvi/GetAdminSettings", {
  success: AdminSettings,
  staleTime: "1 minute",
  reactivityKeys: () => ["admin"]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.admin.settings().pipe(Effect.orDie)
  }))
}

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

class UpdateAdminSettings extends Command.Service<UpdateAdminSettings>()("aruvi/UpdateAdminSettings", {
  args: { signupEnabled: Schema.optional(Schema.Boolean), allowPrivateNetworkFetch: Schema.optional(Schema.Boolean) }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    return (payload) => api.admin.updateSettings({ payload }).pipe(Effect.andThen(reactivity.invalidate(["admin", "session"])), Effect.ignore)
  }))
}

const AdminMessage = UiSchema.TaggedEnum({
  ToggledSignup: { on: Schema.Boolean },
  ToggledPrivateFetch: { on: Schema.Boolean },
  ClickedDelete: { id: Schema.String },
  CancelledDelete: {},
  ConfirmedDelete: { id: Schema.String, name: Schema.String },
  FinishedDelete: {}
})

class DeleteUser extends Command.Service<DeleteUser>()("aruvi/DeleteUser", {
  args: { id: Schema.String, name: Schema.String },
  success: AdminMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ id, name }) =>
      api.admin.deleteUser({ params: { id } }).pipe(
        Effect.andThen(reactivity.invalidate(["admin"])),
        Effect.andThen(changes.notify(t.deleted(name))),
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.as(AdminMessage.FinishedDelete())
      )
  }))
}

export const AdminPage = Html.component({
  name: "AdminPage",
  model: Schema.Struct({ confirming: Schema.NullOr(Schema.String) }),
  message: AdminMessage,
  queries: {
    settings: { query: GetAdminSettings, args: () => ({}) },
    users: { query: ListUsers, args: () => ({}) }
  }
}).make({
  init: () => ({ confirming: null }),
  update: ($, message) =>
    AdminMessage.match(message, {
      ToggledSignup: ({ on }) => $.run(UpdateAdminSettings.make({ signupEnabled: on })),
      ToggledPrivateFetch: ({ on }) => $.run(UpdateAdminSettings.make({ allowPrivateNetworkFetch: on })),
      ClickedDelete: ({ id }) => $.evolve({ confirming: id }),
      CancelledDelete: () => $.evolve({ confirming: null }),
      ConfirmedDelete: ({ id, name }) => $.run(DeleteUser.make({ id, name })),
      FinishedDelete: () => $.evolve({ confirming: null })
    }),
  head: () => [Head.title(t.title)],
  view: (h, model) =>
    h.section.class("page", "settings").children(
      h.header.class("page-header").children(h.h1(t.title), h.p.class("muted").children(t.intro)),
      AsyncResult.match(h.queries.settings, {
        onInitial: () => h.p.class("muted").children(strings.loading),
        onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
        onSuccess: ({ value }) =>
          h.section.class("card-section").attr("aria-labelledby", "instance-title").children(
            h.h2.id("instance-title").children(t.instance),
            h.label.class("switch-row").children(
              h.input.attrs({ type: "checkbox", role: "switch" }).checked(value.signupEnabled && !value.signupForcedOff)
                .disabled(value.signupForcedOff)
                .on("change", ({ checked }) => AdminMessage.ToggledSignup({ on: checked })),
              h.span(h.strong(t.signups), h.span.class("hint").children(value.signupForcedOff ? t.signupsForced : t.signupsHint))
            ),
            h.label.class("switch-row").children(
              h.input.attrs({ type: "checkbox", role: "switch" }).checked(value.allowPrivateNetworkFetch)
                .on("change", ({ checked }) => AdminMessage.ToggledPrivateFetch({ on: checked })),
              h.span(h.strong(t.privateFetch), h.span.class("hint").children(t.privateFetchHint))
            )
          )
      }),
      AiSection(h, { props: { scope: "instance" } }),
      h.section.class("card-section").attr("aria-labelledby", "users-title").children(
        h.h2.id("users-title").children(t.users),
        h.p.class("muted").children(t.usersIntro),
        AsyncResult.match(h.queries.users, {
          onInitial: () => h.p.class("muted").children(strings.loading),
          onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
          onSuccess: ({ value }) =>
            h.table.class("table").children(
              h.thead(h.tr(
                h.th.attr("scope", "col").children(strings.auth.name),
                h.th.attr("scope", "col").children(strings.auth.email),
                h.th.attr("scope", "col").children(t.role),
                h.th.attr("scope", "col").children(t.joined),
                h.th.attr("scope", "col").children(h.span.class("visually-hidden").children(t.actions))
              )),
              h.tbody(value.map((user) =>
                h.tr.key(user.id).children(
                  h.td(user.name),
                  h.td(user.email),
                  h.td(user.role === "admin" ? t.adminRole : t.memberRole),
                  h.td(exactTime(user.createdAt)),
                  h.td(
                    user.role === "admin"
                      ? null
                      : model.confirming === user.id
                      ? h.div.class("row-actions").attr("role", "group").attr("aria-label", t.confirmDelete(user.name)).children(
                        h.span.class("visually-hidden").children(t.confirmDelete(user.name)),
                        h.button.class("button", "small", "danger").attr("type", "button").disabled(h.isRunning(DeleteUser))
                          .on("click", AdminMessage.ConfirmedDelete({ id: user.id, name: user.name })).children(t.confirmDeleteButton),
                        h.button.class("button", "small").attr("type", "button")
                          .on("click", AdminMessage.CancelledDelete()).children(t.cancel)
                      )
                      : h.button.class("button", "small", "danger").attrs({ type: "button", "aria-label": t.deleteUser(user.name) })
                        .on("click", AdminMessage.ClickedDelete({ id: user.id })).children(icon(h, "trash"))
                  )
                )
              ))
            )
        })
      )
    )
}).pipe(
  Component.provide(
    Layer.mergeAll(GetAdminSettings.layer, ListUsers.layer, UpdateAdminSettings.layer, DeleteUser.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)
