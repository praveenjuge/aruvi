import { AdminSettings as InstanceSettings, AdminUser, PersonalLink } from "@aruvi/api/AdminApi"
import { Effect, Layer, Option, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Query, UiSchema, Validation } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Form } from "effect/ui/kit"
import { AiSection } from "../../components/AiSection.ts"
import { confirmDialog, textField } from "../../components/Controls.ts"
import { icon } from "../../components/Icons.ts"
import { sizeText } from "../../components/Size.ts"
import { exactTime } from "../../components/Time.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { CopyText } from "../../services/Commands.ts"
import { secretBox } from "./AccessSections.ts"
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

// Spaces around the address, as pasting leaves, are trimmed by the server.
const [isEmail] = Validation.Rule.email()
const PersonForm = Validation.make({
  email: { required: strings.auth.emailRequired, rules: [[(value: string) => isEmail(value.trim(), {}), strings.auth.emailInvalid]] }
})
const nobody = PersonForm.init({ email: "" })

const AdminMessage = UiSchema.TaggedEnum({
  ClickedDelete: { id: Schema.String },
  CancelledDelete: {},
  ConfirmedDelete: { id: Schema.String, email: Schema.String },
  FinishedDelete: {},
  UpdatedEmail: { value: Schema.String },
  SubmittedPerson: {},
  AddedPerson: { link: PersonalLink },
  FailedPerson: { message: Schema.String },
  ClickedNewLink: { id: Schema.String },
  MadeLink: { link: PersonalLink },
  FailedLink: {},
  ClickedCopyLink: {}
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

class AddPerson extends Command.Service<AddPerson>()("aruvi/AddPerson", {
  args: { email: Schema.String },
  success: AdminMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    return ({ email }) =>
      api.admin.addUser({ payload: { email } }).pipe(
        Effect.tap(() => reactivity.invalidate(["admin"])),
        Effect.map((link) => AdminMessage.AddedPerson({ link })),
        Effect.catchTag("BadRequest", ({ message }) => Effect.succeed(AdminMessage.FailedPerson({ message }))),
        Effect.orElseSucceed(() => AdminMessage.FailedPerson({ message: strings.errors.generic }))
      )
  }))
}

class CreateLink extends Command.Service<CreateLink>()("aruvi/CreateLink", {
  args: { id: Schema.String },
  success: AdminMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const changes = yield* ChangeLog
    return ({ id }) =>
      api.admin.createLink({ params: { id } }).pipe(
        Effect.map((link) => AdminMessage.MadeLink({ link })),
        Effect.catch(() => Effect.as(changes.notify(strings.errors.generic, "error"), AdminMessage.FailedLink()))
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
    deleting: Schema.Boolean,
    person: PersonForm.State,
    adding: Schema.Boolean,
    // The last link made here, until another is.
    link: Schema.NullOr(PersonalLink)
  }),
  message: AdminMessage,
  queries: {
    settings: { query: GetAdminSettings, args: () => ({}) },
    users: { query: ListUsers, args: () => ({}) }
  }
}).make({
  init: () => ({ confirming: null, deleting: false, person: nobody, adding: false, link: null }),
  update: ($, message) =>
    AdminMessage.match(message, {
      ClickedDelete: ({ id }) => $.evolve({ confirming: id }),
      CancelledDelete: () => $.model.deleting ? $.model : $.evolve({ confirming: null }),
      ConfirmedDelete: ({ id, email }) => $.model.deleting ? $.model : $.evolve({ deleting: true }).run(DeleteUser.make({ id, email })),
      // Its link may be the one that shows.
      FinishedDelete: () => $.evolve({ confirming: null, deleting: false, link: null }),
      UpdatedEmail: ({ value }) => $.evolve({ person: PersonForm.change("email", value) }),
      SubmittedPerson: () => {
        if ($.model.adding) return $.model
        const person = PersonForm.submit($.model.person)
        return Option.match(PersonForm.validate(person).value, {
          onNone: () => $.evolve({ person: () => person }),
          onSome: ({ email }) => $.evolve({ person: () => person, adding: true, link: null }).run(AddPerson.make({ email }))
        })
      },
      AddedPerson: ({ link }) => $.evolve({ person: () => nobody, adding: false, link }),
      FailedPerson: ({ message }) => $.evolve({ adding: false, person: PersonForm.reject({ email: [message] }) }),
      ClickedNewLink: ({ id }) => $.evolve({ link: null }).run(CreateLink.make({ id })),
      MadeLink: ({ link }) => $.evolve({ link }),
      FailedLink: () => $.model,
      ClickedCopyLink: () => $.model.link === null ? $.model : $.run(CopyText.make({ text: $.model.link.url, done: strings.settings.copied }))
    }),
  view: (h, model) => {
    const person = PersonForm.validate(model.person).fields.email
    return h.div.class("stack").children(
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
                  h.td(user.joined ? exactTime(user.createdAt) : t.notJoined),
                  h.td.class("nowrap").children(sizeText(user.filesBytes)),
                  h.td(number.format(user.aiToday)),
                  h.td(
                    user.role === "admin" ? null : h.div.class("row-actions").children(
                      h.button.class("button", "small").attrs({ type: "button", "aria-label": t.newLinkFor(user.email) })
                        .disabled(h.isRunning(CreateLink)).on("click", AdminMessage.ClickedNewLink({ id: user.id }))
                        .children(t.newLink),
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
        model.link !== null && secretBox(h, model.link.url, t.linkShownOnce(model.link.email, exactTime(model.link.expiresAt)), AdminMessage.ClickedCopyLink()),
        Form(h, {
          onEmit: () => AdminMessage.SubmittedPerson(),
          view: (form) =>
            form.root(h.form.class("inline-form")).children(
              textField(h, {
                key: "person-email",
                label: t.personEmail,
                hideLabel: true,
                placeholder: t.personEmail,
                type: "email",
                value: person.value,
                check: person,
                onUpdate: (value) => AdminMessage.UpdatedEmail({ value })
              }),
              h.button.class("button").attr("type", "submit").disabled(model.adding || person.value.trim() === "").children(icon(h, "plus"), t.addPerson)
            )
        })
      ),
      LimitsSection(h, {})
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(GetAdminSettings.layer, ListUsers.layer, DeleteUser.layer, AddPerson.layer, CreateLink.layer, CopyText.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)
