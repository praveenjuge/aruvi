import { Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { emptyState } from "../../components/EmptyState.ts"
import { icon } from "../../components/Icons.ts"
import { timeView } from "../../components/Time.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { ListAgents } from "../../services/Library.ts"
import { strings } from "../../strings.ts"
import { SelectMenu } from "../../components/SelectMenu.ts"
import { TokensSection, WebhooksSection } from "./AccessSections.ts"
import { PasswordSection } from "./PasswordSection.ts"
import { SessionsSection } from "./SessionsSection.ts"
import { TwoStepSection } from "./TwoStepSection.ts"

const t = strings.settings

const ConnectionMessage = UiSchema.TaggedEnum({
  ClickedDisconnect: { clientId: Schema.String },
  PickedAccess: { clientId: Schema.String, value: Schema.String }
})

class DisconnectAgent extends Command.Service<DisconnectAgent>()("aruvi/DisconnectAgent", {
  args: { clientId: Schema.String }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ clientId }) =>
      api.account.disconnectAgent({ params: { clientId } }).pipe(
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
      api.account.setAgentAccess({ params: { clientId }, payload: { access } }).pipe(
        Effect.andThen(changes.notify(t.accessChanged)),
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.ensuring(reactivity.invalidate(["agents"]))
      )
  }))
}

/** The agents that can use the library, and where you're signed in. */
export const ConnectionSettings = Html.component({
  name: "ConnectionSettings",
  model: Schema.Struct({}),
  message: ConnectionMessage,
  queries: {
    agents: { query: ListAgents, args: () => ({}) }
  }
}).make({
  init: () => ({}),
  update: {
    ClickedDisconnect: ($, { clientId }) => $.run(DisconnectAgent.make({ clientId })),
    PickedAccess: ($, { clientId, value }) => $.run(SetAgentAccess.make({ clientId, access: value === "read" ? "read" : "write" }))
  },
  view: (h) => {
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
        // The command carries the MCP address, which any other agent needs too.
        h.pre.class("code-block").children(h.code(`claude mcp add --transport http aruvi ${location.origin}/mcp`)),
        h.p.class("setting-hint").children(
          h.a.attrs({ href: "https://aruvi.praveenjuge.com/agents", target: "_blank", rel: "noopener" }).children(t.otherAgent),
          " · ",
          h.a.attr("href", "/api/v1/docs").children(t.apiDocs)
        )
      ),
      PasswordSection(h, {}),
      TwoStepSection(h, {}),
      TokensSection(h, {}),
      WebhooksSection(h, {}),
      SessionsSection(h, {})
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(ListAgents.layer, DisconnectAgent.layer, SetAgentAccess.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)
