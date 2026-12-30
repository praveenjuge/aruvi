import { AdminSettings as InstanceSettings, AdminUser } from "@aruvi/api/AdminApi"
import { Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Query, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import { AiSection } from "../../components/AiSection.ts"
import { confirmDialog } from "../../components/Controls.ts"
import { icon } from "../../components/Icons.ts"
import { sizeText } from "../../components/Size.ts"
import { dayOf } from "../../components/Time.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { HostingSection } from "./HostingSection.ts"
import { LimitsSection } from "./LimitsSection.ts"
import { strings } from "../../strings.ts"

const t = strings.admin
const number = new Intl.NumberFormat(document.documentElement.lang || "en")

class GetAdminSettings extends Query.Service<GetAdminSettings>()("aruvi/GetAdminSettings", {
  success: InstanceSettings,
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

const AdminMessage = UiSchema.TaggedEnum({
  ClickedDelete: { id: Schema.String },
  CancelledDelete: {},
  ConfirmedDelete: { id: Schema.String, email: Schema.String },
  FinishedDelete: {},
  ClickedNewPassword: { id: Schema.String, email: Schema.String },
  FinishedNewPassword: {}
})

class DeleteUser extends Command.Service<DeleteUser>()("aruvi/DeleteUser", {
  args: { id: Schema.String, email: Schema.String },
  success: AdminMessage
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
        Effect.as(AdminMessage.FinishedDelete())
      )
  }))
}

class SendNewPassword extends Command.Service<SendNewPassword>()("aruvi/SendNewPassword", {
  args: { id: Schema.String, email: Schema.String },
  success: AdminMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ id, email }) =>
      api.admin.newPassword({ params: { id } }).pipe(
        Effect.andThen(changes.notify(t.newPasswordSent(email))),
        Effect.catchTag("BadRequest", ({ message }) => changes.notify(message, "error")),
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.as(AdminMessage.FinishedNewPassword())
      )
  }))
}

/** The version that's running, and how the next one gets here. */
const updates = (h: Html.H<typeof AdminMessage.Type>, { version, automaticUpdates: automatic }: typeof InstanceSettings.Type) =>
  h.section.class("card-section").attr("aria-labelledby", "updates-title").children(
    h.div.class("section-intro").children(h.h2.id("updates-title").children(t.updates), h.p.class("setting-hint").children(t.runs(version))),
    automatic !== null && h.div.class("setting-rows").children(
      h.div.class("setting-row").children(
        h.div.class("setting-text").children(
          h.span.class("setting-title").children(automatic.on ? t.automaticOn : t.automatic),
          h.span.class("setting-hint").children(automatic.on ? t.automaticOnHint : t.automaticHint)
        ),
        h.div.class("row-actions").children(
          h.a.class("button", "small").attrs({ href: automatic.url, target: "_blank", rel: "noopener noreferrer" })
            .children(icon(h, "externalLink"), automatic.on ? t.updateNow : t.automaticTurnOn)
        )
      )
    )
  )

/** The settings for this whole Aruvi: updates, its AI, and the accounts on it. */
export const AdminSettings = Html.component({
  name: "AdminSettings",
  model: Schema.Struct({
    confirming: Schema.NullOr(Schema.String),
    deleting: Schema.Boolean
  }),
  message: AdminMessage,
  queries: {
    settings: { query: GetAdminSettings, args: () => ({}) },
    users: { query: ListUsers, args: () => ({}) }
  }
}).make({
  init: () => ({ confirming: null, deleting: false }),
  update: ($, message) =>
    AdminMessage.match(message, {
      ClickedDelete: ({ id }) => $.evolve({ confirming: id }),
      CancelledDelete: () => $.model.deleting ? $.model : $.evolve({ confirming: null }),
      ConfirmedDelete: ({ id, email }) => $.model.deleting ? $.model : $.evolve({ deleting: true }).run(DeleteUser.make({ id, email })),
      FinishedDelete: () => $.evolve({ confirming: null, deleting: false }),
      ClickedNewPassword: ({ id, email }) => $.run(SendNewPassword.make({ id, email })),
      FinishedNewPassword: () => $.model
    }),
  view: (h, model) =>
    h.div.class("stack").children(
      AsyncResult.match(h.queries.settings, {
        onInitial: () => h.p.class("muted").children(strings.loading),
        onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
        onSuccess: ({ value }) => updates(h, value)
      }),
      HostingSection(h, {}),
      AiSection(h, {}),
      h.section.class("card-section").attr("aria-labelledby", "users-title").children(
        h.div.class("section-intro").children(h.h2.id("users-title").children(t.users), h.p.class("setting-hint").children(t.usersHint)),
        AsyncResult.match(h.queries.users, {
          onInitial: () => h.p.class("muted").children(strings.loading),
          onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
          onSuccess: ({ value }) =>
            h.div.class("table-wrap").children(h.table.class("table").children(
              h.thead(h.tr(
                h.th.attr("scope", "col").children(strings.auth.email),
                h.th.attr("scope", "col").children(t.role),
                h.th.attr("scope", "col").children(t.joined),
                h.th.attr("scope", "col").children(strings.hosting.files),
                h.th.attr("scope", "col").children(strings.hosting.ai),
                h.th.attr("scope", "col").children(h.span.class("visually-hidden").children(t.actions))
              )),
              h.tbody(value.map((user) =>
                h.tr.key(user.id).children(
                  h.td(user.email),
                  h.td(user.role === "admin" ? t.adminRole : t.memberRole),
                  h.td.class("nowrap").children(dayOf(user.createdAt)),
                  h.td.class("nowrap").children(sizeText(user.filesBytes)),
                  h.td(number.format(user.aiToday)),
                  h.td(
                    user.role === "admin" ? null : h.div.class("row-actions").children(
                      h.button.class("button", "small").attrs({ type: "button", "aria-label": t.newPasswordFor(user.email) })
                        .disabled(h.isRunning(SendNewPassword)).on("click", AdminMessage.ClickedNewPassword({ id: user.id, email: user.email }))
                        .children(t.newPassword),
                      confirmDialog(h, {
                        key: user.id,
                        open: model.confirming === user.id,
                        trigger: h.button.class("button", "small", "danger").attr("aria-label", t.deleteUser(user.email)).children(icon(h, "trash")),
                        title: t.deleteTitle(user.email),
                        description: t.deleteDescription,
                        cancelLabel: t.cancel,
                        onOpen: AdminMessage.ClickedDelete({ id: user.id }),
                        onClose: AdminMessage.CancelledDelete(),
                        confirm: Button(h, {
                          element: h.button.class("button", "danger"),
                          props: { disabled: model.deleting, focusableWhenDisabled: true },
                          onPress: AdminMessage.ConfirmedDelete({ id: user.id, email: user.email })
                        }).children(t.confirmDeleteButton)
                      })
                    )
                  )
                )
              ))
            ))
        })
      ),
      LimitsSection(h, {})
    )
}).pipe(
  Component.provide(
    Layer.mergeAll(GetAdminSettings.layer, ListUsers.layer, DeleteUser.layer, SendNewPassword.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)
