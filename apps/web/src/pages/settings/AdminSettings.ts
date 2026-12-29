import { AdminSettings as InstanceSettings, AdminUser } from "@aruvi/api/AdminApi"
import { Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Query, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import { AiSection } from "../../components/AiSetup.ts"
import { confirmDialog, settingSwitch } from "../../components/Controls.ts"
import { icon } from "../../components/Icons.ts"
import { exactTime } from "../../components/Time.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { CopyText } from "../../services/Commands.ts"
import { secretBox } from "./AccessSections.ts"
import { HostingSection } from "./HostingSection.ts"
import { InvitesSection } from "./InvitesSection.ts"
import { strings } from "../../strings.ts"

const t = strings.admin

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

class UpdateAdminSettings extends Command.Service<UpdateAdminSettings>()("aruvi/UpdateAdminSettings", {
  args: {
    allowPrivateNetworkFetch: Schema.optional(Schema.Boolean),
    updateCheck: Schema.optional(Schema.Boolean)
  }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    return (payload) => api.admin.updateSettings({ payload }).pipe(Effect.andThen(reactivity.invalidate(["admin", "session"])), Effect.ignore)
  }))
}

const AdminMessage = UiSchema.TaggedEnum({
  ToggledUpdateCheck: { on: Schema.Boolean },
  ToggledPrivateFetch: { on: Schema.Boolean },
  ClickedDelete: { id: Schema.String },
  CancelledDelete: {},
  ConfirmedDelete: { id: Schema.String, email: Schema.String },
  FinishedDelete: {},
  ClickedReset: { id: Schema.String, email: Schema.String },
  MadeReset: { email: Schema.String, url: Schema.String },
  FailedReset: {},
  ClickedCopyReset: {}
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

class CreateResetLink extends Command.Service<CreateResetLink>()("aruvi/CreateResetLink", {
  args: { id: Schema.String, email: Schema.String },
  success: AdminMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ id, email }) =>
      api.admin.createResetLink({ params: { id } }).pipe(
        Effect.map(({ url }) => AdminMessage.MadeReset({ email, url })),
        Effect.catch(() => Effect.as(changes.notify(strings.errors.generic, "error"), AdminMessage.FailedReset()))
      )
  }))
}

/** The version that's running, and how the next one gets here. */
const updates = (h: Html.H<typeof AdminMessage.Type>, { version, update, updateCheck, automaticUpdates: automatic }: typeof InstanceSettings.Type) =>
  h.section.class("card-section").attr("aria-labelledby", "updates-title").children(
    h.div.class("section-intro").children(h.h2.id("updates-title").children(t.updates), h.p.class("setting-hint").children(t.runs(version))),
    update !== null && h.p.class("notice").attr("role", "status").children(
      `${t.updateOut(update.version)} `,
      h.a.attrs({ href: update.url, target: "_blank", rel: "noopener noreferrer" }).children(t.updateNotes)
    ),
    h.div.class("setting-rows").children(
      automatic !== null && h.div.class("setting-row").children(
        h.div.class("setting-text").children(
          h.span.class("setting-title").children(automatic.on ? t.automaticOn : t.automatic),
          h.span.class("setting-hint").children(automatic.on ? t.automaticOnHint : t.automaticHint)
        ),
        h.div.class("row-actions").children(
          h.a.class("button", "small").attrs({ href: automatic.url, target: "_blank", rel: "noopener noreferrer" })
            .children(icon(h, "externalLink"), automatic.on ? t.updateNow : t.automaticTurnOn)
        )
      ),
      settingSwitch(h, {
        label: t.updateCheck,
        hint: t.updateCheckHint,
        checked: updateCheck,
        onToggle: (on) => AdminMessage.ToggledUpdateCheck({ on })
      })
    )
  )

/** The settings for this whole Aruvi: fetching, its AI, and the accounts on it. */
export const AdminSettings = Html.component({
  name: "AdminSettings",
  model: Schema.Struct({
    confirming: Schema.NullOr(Schema.String),
    deleting: Schema.Boolean,
    reset: Schema.NullOr(Schema.Struct({ email: Schema.String, url: Schema.String }))
  }),
  message: AdminMessage,
  queries: {
    settings: { query: GetAdminSettings, args: () => ({}) },
    users: { query: ListUsers, args: () => ({}) }
  }
}).make({
  init: () => ({ confirming: null, deleting: false, reset: null }),
  update: ($, message) =>
    AdminMessage.match(message, {
      ToggledPrivateFetch: ({ on }) => $.run(UpdateAdminSettings.make({ allowPrivateNetworkFetch: on })),
      ToggledUpdateCheck: ({ on }) => $.run(UpdateAdminSettings.make({ updateCheck: on })),
      ClickedDelete: ({ id }) => $.evolve({ confirming: id }),
      CancelledDelete: () => $.model.deleting ? $.model : $.evolve({ confirming: null }),
      ConfirmedDelete: ({ id, email }) => $.model.deleting ? $.model : $.evolve({ deleting: true }).run(DeleteUser.make({ id, email })),
      FinishedDelete: () => $.evolve({ confirming: null, deleting: false }),
      ClickedReset: ({ id, email }) => $.evolve({ reset: null }).run(CreateResetLink.make({ id, email })),
      MadeReset: ({ email, url }) => $.evolve({ reset: { email, url } }),
      FailedReset: () => $.model,
      ClickedCopyReset: () => $.model.reset === null ? $.model : $.run(CopyText.make({ text: $.model.reset.url, done: strings.settings.copied }))
    }),
  view: (h, model) =>
    h.div.class("stack").children(
      AsyncResult.match(h.queries.settings, {
        onInitial: () => h.p.class("muted").children(strings.loading),
        onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
        onSuccess: ({ value }) =>
          h.section.class("card-section").attr("aria-labelledby", "instance-title").children(
            h.div.class("section-intro").children(h.h2.id("instance-title").children(t.instance), h.p.class("setting-hint").children(t.instanceHint)),
            h.div.class("setting-rows").children(
            settingSwitch(h, {
              label: t.privateFetch,
              hint: t.privateFetchHint,
              checked: value.allowPrivateNetworkFetch,
              onToggle: (on) => AdminMessage.ToggledPrivateFetch({ on })
            })
            )
          )
      }),
      AsyncResult.isSuccess(h.queries.settings) && updates(h, h.queries.settings.value),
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
                h.th.attr("scope", "col").children(h.span.class("visually-hidden").children(t.actions))
              )),
              h.tbody(value.map((user) =>
                h.tr.key(user.id).children(
                  h.td(user.email),
                  h.td(user.role === "admin" ? t.adminRole : t.memberRole),
                  h.td(exactTime(user.createdAt)),
                  h.td(
                    user.role === "admin" ? null : h.div.class("row-actions").children(
                      h.button.class("button", "small").attrs({ type: "button", "aria-label": t.makeReset(user.email), title: t.makeReset(user.email) })
                        .disabled(h.isRunning(CreateResetLink)).on("click", AdminMessage.ClickedReset({ id: user.id, email: user.email }))
                        .children(icon(h, "key")),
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
        }),
        model.reset !== null && secretBox(h, model.reset.url, t.resetShownOnce(model.reset.email), AdminMessage.ClickedCopyReset())
      ),
      InvitesSection(h, {})
    )
}).pipe(
  Component.provide(
    Layer.mergeAll(GetAdminSettings.layer, ListUsers.layer, UpdateAdminSettings.layer, DeleteUser.layer, CreateResetLink.layer, CopyText.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)
