import { Effect, Layer, Schema } from "effect"
import { Reactivity } from "effect/reactivity"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Head, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { makeRadioGroup } from "effect/ui/kit"
import { AiSection } from "../components/AiSetup.ts"
import { textField } from "../components/Controls.ts"
import { YourData } from "../components/YourData.ts"
import { icon } from "../components/Icons.ts"
import { sizeText } from "../components/Size.ts"
import { timeView } from "../components/Time.ts"
import { ApiClient } from "../services/ApiClient.ts"
import { AuthClient } from "../services/AuthClient.ts"
import { ChangeLog } from "../services/ChangeLog.ts"
import { UpdateSettings } from "../services/Commands.ts"
import { GetSettings, GetStorage, ListAgents } from "../services/Library.ts"
import { AppRoute } from "../routes.ts"
import { ListPasskeys } from "../services/Passkeys.ts"
import { strings } from "../strings.ts"

const t = strings.settings
const Theme = Schema.Literals(["system", "light", "dark"])
const ThemeRadioGroup = makeRadioGroup({ value: Theme })
const themes = [
  { value: "system", icon: "monitor" },
  { value: "light", icon: "sun" },
  { value: "dark", icon: "moon" }
] as const

const SettingsMessage = UiSchema.TaggedEnum({
  PickedTheme: { theme: Theme },
  UpdatedPasskeyName: { value: Schema.String },
  ClickedAddPasskey: {},
  ClickedDeletePasskey: { id: Schema.String },
  FinishedPasskey: { error: Schema.NullOr(Schema.String) },
  ClickedDisconnect: { clientId: Schema.String }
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

class DisconnectAgent extends Command.Service<DisconnectAgent>()("aruvi/DisconnectAgent", {
  args: { clientId: Schema.String }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ clientId }) =>
      api.me.disconnectAgent({ params: { clientId } }).pipe(
        Effect.andThen(reactivity.invalidate(["agents"])),
        Effect.andThen(changes.notify(t.disconnected)),
        Effect.catch(() => changes.notify(strings.errors.generic, "error"))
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
    passkeys: { query: ListPasskeys, args: () => ({}) },
    agents: { query: ListAgents, args: () => ({}) },
    storage: { query: GetStorage, args: () => ({}) }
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
      FinishedPasskey: ({ error }) => $.evolve({ passkeyError: error, passkeyName: error === null ? "" : $.model.passkeyName }),
      ClickedDisconnect: ({ clientId }) => $.run(DisconnectAgent.make({ clientId }))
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
        ThemeRadioGroup(h, {
          props: { value: theme, items: themes.map(({ value }) => ({ value })) },
          onEmit: { Picked: ({ value }) => SettingsMessage.PickedTheme({ theme: value }) },
          view: (group) =>
            group.root(h.div.class("segmented").attr("aria-labelledby", "theme-title")).children(
              themes.map(({ value, icon: name }) =>
                group.radio({ element: h.button.class("tab"), value }).children(icon(h, name), t.themes[value])
              )
            )
        })
      ),
      AiSection(h, { props: { scope: "me" } }),
      h.section.class("card-section").attr("aria-labelledby", "agents-title").children(
        h.h2.id("agents-title").children(t.agents),
        AsyncResult.match(h.queries.agents, {
          onInitial: () => h.p.class("muted").children(strings.loading),
          onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
          onSuccess: ({ value }) =>
            value.length === 0
              ? h.p.class("muted").children(t.noAgents)
              : h.ul.class("plain-list").children(value.map((agent) =>
                h.li.key(agent.clientId).class("plain-row").children(
                  icon(h, "bot"),
                  h.strong.class("grow").attr("title", agent.host ?? "").children(agent.name),
                  agent.lastUsedAt !== null && h.span.class("muted").children(timeView(h, agent.lastUsedAt)),
                  h.button.class("button", "small", "danger").attrs({ type: "button", "aria-label": t.disconnectAgent(agent.name) })
                    .on("click", SettingsMessage.ClickedDisconnect({ clientId: agent.clientId })).children(t.disconnect)
                )
              ))
        }),
        // The command carries the MCP address, so it shows how to connect any agent.
        h.pre.class("code-block").children(h.code(`claude mcp add --transport http aruvi ${location.origin}/mcp`)),
        h.p(h.a.attr("href", "/api/v1/docs").children(t.apiDocs))
      ),
      h.section.class("card-section").attr("aria-labelledby", "passkeys-title").children(
        h.h2.id("passkeys-title").children(t.passkeys),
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
                  h.button.class("button", "small", "danger").attrs({ type: "button", "aria-label": t.removePasskey(key.name ?? t.defaultPasskeyName) })
                    .disabled(busy).on("click", SettingsMessage.ClickedDeletePasskey({ id: key.id })).children(t.remove)
                )
              ))
        }),
        h.form.class("inline-form").on("submit", SettingsMessage.ClickedAddPasskey()).children(
          textField(h, {
            key: "passkey-name",
            label: t.passkeyName,
            hideLabel: true,
            placeholder: t.passkeyNamePlaceholder,
            value: model.passkeyName,
            onUpdate: (value) => SettingsMessage.UpdatedPasskeyName({ value })
          }),
          h.button.class("button").attr("type", "submit").disabled(busy).children(icon(h, "plus"), t.addPasskey)
        ),
        model.passkeyError !== null && h.p.class("notice", "error").attr("role", "alert").children(model.passkeyError)
      ),
      h.section.class("card-section").attr("aria-labelledby", "storage-title").children(
        h.h2.id("storage-title").children(t.storage),
        AsyncResult.match(h.queries.storage, {
          onInitial: () => h.p.class("muted").children(strings.loading),
          onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
          onSuccess: ({ value }) =>
            h.dl.class("details").children(
              h.dt(t.storageTotal), h.dd(h.strong(sizeText(value.total))),
              h.dt(t.storageItems), h.dd(t.countWithSize(value.items.count, sizeText(value.items.bytes))),
              h.dt(t.storageFiles), h.dd(t.countWithSize(value.files.count, sizeText(value.files.bytes))),
              h.dt(t.storageText), h.dd(t.countWithSize(value.text.count, sizeText(value.text.bytes))),
              value.searchIndex > 0 && [h.dt(t.storageIndex), h.dd(sizeText(value.searchIndex))],
              value.trash.count > 0 && [
                h.dt(t.storageTrash),
                h.dd(h.a.attr("href", AppRoute.Trash.href()).children(t.countWithSize(value.trash.count, sizeText(value.trash.bytes))))
              ],
              h.dt(t.storageKept), h.dd(t.storageBackends[value.backend])
            )
        })
      ),
      YourData(h, {})
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(GetSettings.layer, GetStorage.layer, UpdateSettings.layer, ListPasskeys.layer, AddPasskey.layer, DeletePasskey.layer, ListAgents.layer, DisconnectAgent.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(Layer.mergeAll(ApiClient.layer, AuthClient.layer))
    )
  )
)
