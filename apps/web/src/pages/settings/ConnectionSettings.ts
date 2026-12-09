import { Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { textField } from "../../components/Controls.ts"
import { emptyState } from "../../components/EmptyState.ts"
import { icon } from "../../components/Icons.ts"
import { timeView } from "../../components/Time.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { AuthClient } from "../../services/AuthClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { ListAgents } from "../../services/Library.ts"
import { ListPasskeys } from "../../services/Passkeys.ts"
import { strings } from "../../strings.ts"
import { SelectMenu } from "../../components/SelectMenu.ts"
import { TokensSection, WebhooksSection } from "./AccessSections.ts"
import { SessionsSection } from "./SessionsSection.ts"
import { TwoStepSection } from "./TwoStepSection.ts"

const t = strings.settings

const ConnectionMessage = UiSchema.TaggedEnum({
  UpdatedPasskeyName: { value: Schema.String },
  ClickedAddPasskey: {},
  ClickedDeletePasskey: { id: Schema.String },
  FinishedPasskey: { error: Schema.NullOr(Schema.String) },
  ClickedDisconnect: { clientId: Schema.String },
  PickedAccess: { clientId: Schema.String, value: Schema.String }
})

const passkeyResult = Effect.match({
  onSuccess: () => ConnectionMessage.FinishedPasskey({ error: null }),
  onFailure: (error: { readonly message: string }) => ConnectionMessage.FinishedPasskey({ error: error.message })
})

class AddPasskey extends Command.Service<AddPasskey>()("aruvi/AddPasskey", {
  args: { name: Schema.String },
  success: ConnectionMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    const reactivity = yield* Reactivity.Reactivity
    return ({ name }) => auth.addPasskey(name).pipe(Effect.andThen(reactivity.invalidate(["passkeys"])), passkeyResult)
  }))
}

class DeletePasskey extends Command.Service<DeletePasskey>()("aruvi/DeletePasskey", {
  args: { id: Schema.String },
  success: ConnectionMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const auth = yield* AuthClient
    const reactivity = yield* Reactivity.Reactivity
    return ({ id }) => auth.deletePasskey(id).pipe(Effect.andThen(reactivity.invalidate(["passkeys"])), passkeyResult)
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

class SetAgentAccess extends Command.Service<SetAgentAccess>()("aruvi/SetAgentAccess", {
  args: { clientId: Schema.String, access: Schema.Literals(["read", "write"]) }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ clientId, access }) =>
      api.me.setAgentAccess({ params: { clientId }, payload: { access } }).pipe(
        Effect.andThen(changes.notify(t.accessChanged)),
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.ensuring(reactivity.invalidate(["agents"]))
      )
  }))
}

/** The agents that can use the library, the passkeys that sign in to it, and where you're signed in. */
export const ConnectionSettings = Html.component({
  name: "ConnectionSettings",
  model: Schema.Struct({ passkeyName: Schema.String, passkeyError: Schema.NullOr(Schema.String) }),
  message: ConnectionMessage,
  queries: {
    passkeys: { query: ListPasskeys, args: () => ({}) },
    agents: { query: ListAgents, args: () => ({}) }
  }
}).make({
  init: () => ({ passkeyName: "", passkeyError: null }),
  update: {
    UpdatedPasskeyName: ($, { value }) => $.evolve({ passkeyName: value }),
    ClickedAddPasskey: ($) =>
      $.evolve({ passkeyError: null }).run(AddPasskey.make({ name: $.model.passkeyName.trim() || t.defaultPasskeyName })),
    ClickedDeletePasskey: ($, { id }) => $.run(DeletePasskey.make({ id })),
    FinishedPasskey: ($, { error }) => $.evolve({ passkeyError: error, passkeyName: error === null ? "" : $.model.passkeyName }),
    ClickedDisconnect: ($, { clientId }) => $.run(DisconnectAgent.make({ clientId })),
    PickedAccess: ($, { clientId, value }) => $.run(SetAgentAccess.make({ clientId, access: value === "read" ? "read" : "write" }))
  },
  view: (h, model) => {
    const busy = h.isRunning(AddPasskey) || h.isRunning(DeletePasskey)
    return h.div.class("stack").children(
      h.section.class("card-section").attr("aria-labelledby", "agents-title").children(
        h.div.class("section-intro").children(h.h2.id("agents-title").children(t.agents), h.p.class("setting-hint").children(t.agentsHint)),
        AsyncResult.match(h.queries.agents, {
          onInitial: () => h.p.class("muted").children(strings.loading),
          onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
          onSuccess: ({ value }) =>
            value.length === 0
              ? emptyState(h, { icon: "bot", title: t.noAgents, hint: t.noAgentsHint })
              : h.ul.class("plain-list").children(value.map((agent) =>
                h.li.key(agent.clientId).class("plain-row").children(
                  h.span.class("row-icon").children(icon(h, "bot")),
                  h.span.class("setting-text").attr("title", agent.host ?? "").children(
                    h.span.class("setting-title").children(agent.name),
                    agent.lastUsedAt !== null && h.span.class("setting-hint").children(t.lastUsed, " ", timeView(h, agent.lastUsedAt))
                  ),
                  SelectMenu(h, {
                    key: `access-${agent.clientId}`,
                    props: {
                      label: t.accessFor(agent.name),
                      hideLabel: true,
                      quiet: true,
                      value: agent.access,
                      items: [{ value: "write", label: t.accessWrite }, { value: "read", label: t.accessRead }]
                    },
                    onEmit: { Picked: ({ value }) => ConnectionMessage.PickedAccess({ clientId: agent.clientId, value }) }
                  }),
                  h.button.class("button", "small", "danger").attrs({ type: "button", "aria-label": t.disconnectAgent(agent.name) })
                    .on("click", ConnectionMessage.ClickedDisconnect({ clientId: agent.clientId })).children(t.disconnect)
                )
              ))
        }),
        // The command carries the MCP address, so it shows how to connect any agent.
        h.pre.class("code-block").children(h.code(`claude mcp add --transport http aruvi ${location.origin}/mcp`)),
        h.p.class("setting-hint").children(h.a.attr("href", "/api/v1/docs").children(t.apiDocs))
      ),
      h.section.class("card-section").attr("aria-labelledby", "passkeys-title").children(
        h.div.class("section-intro").children(h.h2.id("passkeys-title").children(t.passkeys), h.p.class("setting-hint").children(t.passkeysHint)),
        AsyncResult.match(h.queries.passkeys, {
          onInitial: () => h.p.class("muted").children(strings.loading),
          onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
          onSuccess: ({ value }) =>
            value.length === 0
              ? emptyState(h, { icon: "key", title: t.noPasskeys, hint: t.noPasskeysHint })
              : h.ul.class("plain-list").children(value.map((key) =>
                h.li.key(key.id).class("plain-row").children(
                  h.span.class("row-icon").children(icon(h, "key")),
                  h.span.class("setting-text").children(h.span.class("setting-title").children(key.name ?? t.defaultPasskeyName)),
                  h.button.class("button", "small", "danger").attrs({ type: "button", "aria-label": t.removePasskey(key.name ?? t.defaultPasskeyName) })
                    .disabled(busy).on("click", ConnectionMessage.ClickedDeletePasskey({ id: key.id })).children(t.remove)
                )
              ))
        }),
        h.form.class("inline-form").on("submit", ConnectionMessage.ClickedAddPasskey()).children(
          textField(h, {
            key: "passkey-name",
            label: t.passkeyName,
            hideLabel: true,
            placeholder: t.passkeyNamePlaceholder,
            value: model.passkeyName,
            onUpdate: (value) => ConnectionMessage.UpdatedPasskeyName({ value })
          }),
          h.button.class("button").attr("type", "submit").disabled(busy).children(icon(h, "plus"), t.addPasskey)
        ),
        model.passkeyError !== null && h.p.class("notice", "error").attr("role", "alert").children(model.passkeyError)
      ),
      TwoStepSection(h, {}),
      TokensSection(h, {}),
      WebhooksSection(h, {}),
      SessionsSection(h, {})
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(ListPasskeys.layer, AddPasskey.layer, DeletePasskey.layer, ListAgents.layer, DisconnectAgent.layer, SetAgentAccess.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(Layer.mergeAll(ApiClient.layer, AuthClient.layer))
    )
  )
)
