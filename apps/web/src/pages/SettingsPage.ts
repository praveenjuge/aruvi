import { Effect, Layer, Schema } from "effect"
import { Reactivity } from "effect/reactivity"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Head, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { icon } from "../components/Icons.ts"
import { timeView } from "../components/Time.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { AuthClient } from "../services/AuthClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import { UpdateSettings } from "../services/Commands.ts"
import { GetSettings } from "../services/Library.ts"
import { ListPasskeys } from "../services/Passkeys.ts"
import { strings } from "../strings.ts"

const t = strings.settings
const Theme = Schema.Literals(["system", "light", "dark"])

const SettingsMessage = UiSchema.TaggedEnum({
  PickedTheme: { theme: Theme },
  UpdatedPasskeyName: { value: Schema.String },
  ClickedAddPasskey: {},
  ClickedDeletePasskey: { id: Schema.String },
  FinishedPasskey: { error: Schema.NullOr(Schema.String) }
})
type SettingsMessage = typeof SettingsMessage.Type

class AddPasskey extends Command.Service<AddPasskey>()("aruvi/AddPasskey", {
  args: { name: Schema.String },
  success: SettingsMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    const reactivity = yield* Reactivity.Reactivity
    return ({ name }) =>
      auth.addPasskey(name).pipe(
        Effect.andThen(reactivity.invalidate(["passkeys"])),
        Effect.match({
          onSuccess: () => SettingsMessage.FinishedPasskey({ error: null }),
          onFailure: (error) => SettingsMessage.FinishedPasskey({ error: error.message })
        })
      )
  }))
}

class DeletePasskey extends Command.Service<DeletePasskey>()("aruvi/DeletePasskey", {
  args: { id: Schema.String },
  success: SettingsMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    const reactivity = yield* Reactivity.Reactivity
    return ({ id }) =>
      auth.deletePasskey(id).pipe(
        Effect.andThen(reactivity.invalidate(["passkeys"])),
        Effect.match({
          onSuccess: () => SettingsMessage.FinishedPasskey({ error: null }),
          onFailure: (error) => SettingsMessage.FinishedPasskey({ error: error.message })
        })
      )
  }))
}

export const SettingsPage = Html.component({
  name: "SettingsPage",
  props: Schema.Struct({ name: Schema.String, email: Schema.String }),
  model: Schema.Struct({ passkeyName: Schema.String, passkeyError: Schema.NullOr(Schema.String) }),
  message: SettingsMessage,
  queries: {
    settings: { query: GetSettings, args: () => ({}) },
    passkeys: { query: ListPasskeys, args: () => ({}) }
  }
}).make({
  init: () => ({ passkeyName: "", passkeyError: null }),
  update: ($, message) =>
    SettingsMessage.match(message, {
      PickedTheme: ({ theme }) => $.run(UpdateSettings.make({ patch: { theme } })),
      UpdatedPasskeyName: ({ value }) => $.evolve({ passkeyName: value }),
      ClickedAddPasskey: () =>
        $.evolve({ passkeyError: null }).run(AddPasskey.make({ name: $.model.passkeyName.trim() || t.defaultPasskeyName })),
      ClickedDeletePasskey: ({ id }) => $.run(DeletePasskey.make({ id })),
      FinishedPasskey: ({ error }) => $.evolve({ passkeyError: error, passkeyName: error === null ? "" : $.model.passkeyName })
    }),
  head: () => [Head.title(t.title)],
  view: (h, model) => {
    const theme = AsyncResult.isSuccess(h.queries.settings) ? h.queries.settings.value.theme : "system"
    const busy = h.isRunning(AddPasskey) || h.isRunning(DeletePasskey)
    return h.section.class("page", "settings").children(
      h.header.class("page-header").children(h.h1(t.title)),
      h.section.class("card-section").attr("aria-labelledby", "account-title").children(
        h.h2.id("account-title").children(t.account),
        h.dl.class("details").children(
          h.dt(strings.auth.name), h.dd(h.props.name),
          h.dt(strings.auth.email), h.dd(h.props.email)
        )
      ),
      h.section.class("card-section").attr("aria-labelledby", "theme-title").children(
        h.h2.id("theme-title").children(t.appearance),
        h.div.class("segmented").attrs({ role: "radiogroup", "aria-labelledby": "theme-title" }).children(
          (["system", "light", "dark"] as const).map((value) =>
            h.button.key(value).class("tab").attrs({ type: "button", role: "radio", "aria-checked": `${theme === value}` })
              .on("click", SettingsMessage.PickedTheme({ theme: value }))
              .children(icon(h, value === "system" ? "monitor" : value === "light" ? "sun" : "moon"), t.themes[value])
          )
        )
      ),
      h.section.class("card-section").attr("aria-labelledby", "passkeys-title").children(
        h.h2.id("passkeys-title").children(t.passkeys),
        h.p.class("muted").children(t.passkeysIntro),
        AsyncResult.match(h.queries.passkeys, {
          onInitial: () => h.p.class("muted").children(strings.loading),
          onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
          onSuccess: ({ value }) =>
            value.length === 0
              ? h.p.class("muted").children(t.noPasskeys)
              : h.ul.class("plain-list").children(value.map((key) =>
                h.li.key(key.id).class("plain-row").children(
                  icon(h, "key"),
                  h.span.class("grow").children(key.name ?? t.defaultPasskeyName),
                  h.span.class("muted").children(t.added, " ", timeView(h, key.createdAt)),
                  h.button.class("button", "small", "danger").attrs({ type: "button", "aria-label": t.removePasskey(key.name ?? t.defaultPasskeyName) })
                    .disabled(busy).on("click", SettingsMessage.ClickedDeletePasskey({ id: key.id })).children(t.remove)
                )
              ))
        }),
        h.form.class("inline-form").on("submit", SettingsMessage.ClickedAddPasskey()).children(
          h.label.class("visually-hidden").attr("for", "passkey-name").children(t.passkeyName),
          h.input.class("input").id("passkey-name").attrs({ placeholder: t.passkeyNamePlaceholder, autocomplete: "off" })
            .value(model.passkeyName).on("input", ({ value }) => SettingsMessage.UpdatedPasskeyName({ value })),
          h.button.class("button").attr("type", "submit").disabled(busy).children(icon(h, "plus"), t.addPasskey)
        ),
        model.passkeyError !== null && h.p.class("notice", "error").attr("role", "alert").children(model.passkeyError)
      )
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(GetSettings.layer, UpdateSettings.layer, ListPasskeys.layer, AddPasskey.layer, DeletePasskey.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(Layer.mergeAll(ApiClient.layer, AuthClient.layer))
    )
  )
)
