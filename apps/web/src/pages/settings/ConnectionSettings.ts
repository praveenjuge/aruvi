import type { ConnectedAgent } from "@aruvi/api/AccountApi"
import { EXTENSION_CLIENTS } from "@aruvi/api/Authorization"
import { type Access, type ApiToken, Access as AccessSchema, type Webhook } from "@aruvi/api/domain/Access"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { dialogWindow, formDialog, segmented, textField } from "../../components/Controls.ts"
import { agentBrand, type BrandName, brandMark } from "../../components/Brands.ts"
import { CopyBox } from "../../components/CopyBox.ts"
import { emptyState } from "../../components/EmptyState.ts"
import { icon, type IconName } from "../../components/Icons.ts"
import { RowMenu } from "../../components/RowMenu.ts"
import { SelectMenu } from "../../components/SelectMenu.ts"
import { timeView } from "../../components/Time.ts"
import { serverAddress } from "../../services/Address.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import {
  CreateToken,
  CreateWebhook,
  DeleteToken,
  DeleteWebhook,
  DisconnectAgent,
  ListTokens,
  ListWebhooks,
  SetAgentAccess,
  TestWebhook
} from "../../services/Connections.ts"
import { ListAgents } from "../../services/Library.ts"
import { strings } from "../../strings.ts"
import { loaded, settingItem, settingsPage, settingsSection } from "./Parts.ts"
import { SharedLinks } from "./SharedLinks.ts"

const t = strings.settings
const DOCS = "https://aruvi.praveenjuge.com"

const Step = Schema.Literals(["pick", "agent", "token", "webhook", "secret"])

const ConnectionMessage = UiSchema.TaggedEnum({
  ClickedConnect: { step: Step },
  ClosedConnect: {},
  UpdatedText: { value: Schema.String },
  PickedNewAccess: { access: AccessSchema },
  Submitted: {},
  Made: { secret: Schema.NullOr(Schema.String), error: Schema.NullOr(Schema.String) },
  PickedAccess: { clientId: Schema.String, access: AccessSchema },
  Disconnected: { clientId: Schema.String },
  DeletedToken: { id: Schema.String },
  PickedForWebhook: { id: Schema.String, action: Schema.String }
})
type ConnectionMessage = typeof ConnectionMessage.Type
type H = Html.H<ConnectionMessage>

/** `text` is the token's name or the webhook's address, whichever is being made. */
const ConnectionModel = Schema.Struct({
  connecting: Schema.Boolean,
  step: Step,
  making: Schema.Literals(["token", "webhook"]),
  text: Schema.String,
  access: AccessSchema,
  secret: Schema.String,
  error: Schema.NullOr(Schema.String)
})

const start = { text: "", access: "write", secret: "", error: null } as const

export const ConnectionSettings = Html.component({
  name: "ConnectionSettings",
  model: ConnectionModel,
  message: ConnectionMessage,
  queries: {
    agents: { query: ListAgents, args: () => ({}) },
    tokens: { query: ListTokens, args: () => ({}) },
    webhooks: { query: ListWebhooks, args: () => ({}) }
  }
}).make({
  init: () => ({ ...start, connecting: false, step: "pick" as const, making: "token" as const }),
  update: {
    ClickedConnect: ($, { step }) =>
      $.evolve({ ...start, connecting: true, step, making: step === "webhook" ? "webhook" : "token" }),
    ClosedConnect: ($) => $.evolve({ connecting: false }),
    UpdatedText: ($, { value }) => $.evolve({ text: value }),
    PickedNewAccess: ($, { access }) => $.evolve({ access }),
    Submitted: ($) => {
      const text = $.model.text.trim()
      if (text === "") return $.model
      const step = $.evolve({ error: null })
      return $.model.making === "token"
        ? step.run(CreateToken.make({ name: text, access: $.model.access }).pipe(Command.map((made) => ConnectionMessage.Made(made))))
        : step.run(CreateWebhook.make({ url: text }).pipe(Command.map((made) => ConnectionMessage.Made(made))))
    },
    // Opens the window again if it was closed meanwhile: this is the only time the secret shows.
    Made: ($, { secret, error }) =>
      secret === null ? $.evolve({ error }) : $.evolve({ connecting: true, step: "secret", secret, error: null }),
    PickedAccess: ($, { clientId, access }) => $.run(SetAgentAccess.make({ clientId, access })),
    Disconnected: ($, { clientId }) => $.run(DisconnectAgent.make({ clientId })),
    DeletedToken: ($, { id }) => $.run(DeleteToken.make({ id })),
    PickedForWebhook: ($, { id, action }) =>
      action === "test" ? $.run(TestWebhook.make({ id })) : $.run(DeleteWebhook.make({ id }))
  },
  view: (h, model) => {
    const { agents, tokens, webhooks } = h.queries
    return settingsPage(
      h,
      "connections",
      h.button.class("button", "primary").attr("type", "button").on("click", ConnectionMessage.ClickedConnect({ step: "pick" }))
        .children(icon(h, "plus"), t.connect),
      settingsSection(
        h,
        { id: "connected-title", title: t.connected },
        loaded(h, AsyncResult.all({ agents, tokens, webhooks }), (all) =>
          all.agents.length + all.tokens.length + all.webhooks.length === 0
            ? nothingYet(h)
            : h.ul.class("settings-card").children(
              all.agents.map((agent) => agentRow(h, agent)),
              all.tokens.map((token) => tokenRow(h, token)),
              all.webhooks.map((hook) => webhookRow(h, hook))
            )),
        h.p.class("setting-hint").children(t.apiDocsHint, " ", h.a.attr("href", "/api/v1/docs").children(t.apiDocs))
      ),
      SharedLinks(h, {}),
      connectDialog(h, model, h.isRunning(CreateToken) || h.isRunning(CreateWebhook))
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(
      ListAgents.layer,
      ListTokens.layer,
      ListWebhooks.layer,
      DisconnectAgent.layer,
      SetAgentAccess.layer,
      CreateToken.layer,
      DeleteToken.layer,
      CreateWebhook.layer,
      DeleteWebhook.layer,
      TestWebhook.layer
    ).pipe(Layer.provide(ChangeLog.layer), Layer.provide(ApiClient.layer))
  )
)

const nothingYet = (h: H) =>
  h.div.class("settings-card").children(emptyState(h, {
    icon: "plug",
    title: t.nothingConnected,
    hint: t.nothingConnectedHint,
    action: h.div.class("row-actions").children(
      h.button.class("button").attr("type", "button").on("click", ConnectionMessage.ClickedConnect({ step: "agent" }))
        .children(icon(h, "bot"), t.connectAgent),
      h.a.class("button").attrs({ href: `${DOCS}/extension`, target: "_blank", rel: "noopener" }).children(icon(h, "puzzle"), t.getExtension)
    )
  }))

const accessLabel = (access: Access) => access === "read" ? t.accessRead : t.accessWrite
const accessItems = (["write", "read"] as const).map((value) => ({ value, label: accessLabel(value) }))

const extensions: ReadonlySet<string> = new Set(Object.values(EXTENSION_CLIENTS).map(({ clientId }) => clientId))

/** What it is, what it may do where there is no room for that beside it, and when it was last here. */
const about = (h: H, kind: string, access: string, last: ReadonlyArray<string | ReturnType<typeof timeView<ConnectionMessage>>>) => [
  kind,
  h.span.class("on-phone").children(` · ${access}`),
  " · ",
  ...last
]

const lastUsed = (h: H, at: number | null) => at === null ? [t.neverUsed] : [t.used, " ", timeView(h, at)]

const agentRow = (h: H, agent: ConnectedAgent) => {
  const extension = extensions.has(agent.clientId)
  return settingItem(
    h,
    agent.clientId,
    {
      icon: extension ? "puzzle" : "bot",
      brand: agentBrand(agent.name),
      title: agent.name,
      hint: about(h, extension ? t.extension : t.agent, accessLabel(agent.access), lastUsed(h, agent.lastUsedAt))
    },
    h.div.class("not-on-phone").children(SelectMenu(h, {
      key: `access-${agent.clientId}`,
      props: { label: t.accessFor(agent.name), hideLabel: true, quiet: true, value: agent.access, items: accessItems },
      onEmit: { Picked: ({ value }) => ConnectionMessage.PickedAccess({ clientId: agent.clientId, access: value === "read" ? "read" : "write" }) }
    })),
    RowMenu(h, {
      key: `more-${agent.clientId}`,
      props: {
        label: t.more(agent.name),
        groups: [{
          items: [
            ...accessItems.map(({ value, label }) => ({
              value,
              label,
              icon: value === agent.access ? "check" as const : value === "read" ? "later" as const : "pencil" as const,
              onlyOnPhone: true
            })),
            { value: "disconnect", label: t.disconnect, icon: "x", danger: true }
          ]
        }]
      },
      onEmit: {
        Picked: ({ value }) =>
          value === "disconnect"
            ? ConnectionMessage.Disconnected({ clientId: agent.clientId })
            : ConnectionMessage.PickedAccess({ clientId: agent.clientId, access: value === "read" ? "read" : "write" })
      }
    })
  )
}

const tokenRow = (h: H, token: ApiToken) =>
  settingItem(
    h,
    token.id,
    { icon: "key", title: token.name, hint: about(h, t.token, accessLabel(token.access), lastUsed(h, token.lastUsedAt)) },
    h.span.class("row-note", "not-on-phone").children(accessLabel(token.access)),
    RowMenu(h, {
      key: `more-${token.id}`,
      props: { label: t.more(token.name), groups: [{ items: [{ value: "delete", label: t.tokenDelete, icon: "trash", danger: true }] }] },
      onEmit: { Picked: () => ConnectionMessage.DeletedToken({ id: token.id }) }
    })
  )

const webhookRow = (h: H, hook: Webhook) => {
  const name = hook.url.replace(/^https?:\/\//, "")
  return settingItem(
    h,
    hook.id,
    {
      icon: "webhook",
      title: name,
      hint: about(
        h,
        t.webhook,
        t.getsChanges,
        hook.lastAt === null
          ? [t.webhookNotSent]
          : [...(hook.lastError === null ? [t.webhookAnswered(hook.lastStatus ?? 0), ", "] : []), timeView(h, hook.lastAt)]
      ),
      error: hook.lastError
    },
    h.span.class("row-note", "not-on-phone").children(t.getsChanges),
    RowMenu(h, {
      key: `more-${hook.id}`,
      props: {
        label: t.more(name),
        groups: [
          { items: [{ value: "test", label: t.webhookTest, icon: "play" }] },
          { items: [{ value: "remove", label: t.webhookRemove, icon: "trash", danger: true }] }
        ]
      },
      onEmit: { Picked: ({ value }) => ConnectionMessage.PickedForWebhook({ id: hook.id, action: value }) }
    })
  )
}

const anyAgents: ReadonlyArray<BrandName> = ["openai", "cursor", "copilot", "gemini"]

const choiceText = (h: H, name: IconName, title: string, hint: string) => [
  h.span.class("row-icon").children(icon(h, name)),
  h.span.class("setting-text").children(h.span.class("setting-title").children(title), h.span.class("setting-hint").children(hint)),
  icon(h, "chevronRight")
]

const connectDialog = (h: H, model: typeof ConnectionModel.Type, busy: boolean) => {
  const shared = { key: "connect", open: model.connecting, onClose: ConnectionMessage.ClosedConnect() }
  const form = { ...shared, disabled: busy || model.text.trim() === "", error: model.error, onSubmit: ConnectionMessage.Submitted() }
  const done = h.div.class("dialog-actions").children(
    h.button.class("button", "primary").attr("type", "button").on("click", ConnectionMessage.ClosedConnect()).children(t.done)
  )
  switch (model.step) {
    case "pick": {
      const choice = (step: typeof Step.Type, name: IconName, title: string, hint: string) =>
        h.button.class("choice").attr("type", "button").on("click", ConnectionMessage.ClickedConnect({ step })).children(...choiceText(h, name, title, hint))
      return dialogWindow(h, { ...shared, title: t.connectTitle }, h.div.class("choices").children(
        choice("agent", "bot", t.agent, t.agentPick),
        h.a.class("choice").attrs({ href: `${DOCS}/extension`, target: "_blank", rel: "noopener" })
          .children(...choiceText(h, "puzzle", t.extension, t.extensionPick)),
        choice("token", "key", t.app, t.tokenPick),
        choice("webhook", "webhook", t.webhook, t.webhookPick)
      ))
    }
    case "agent": {
      const address = `${serverAddress()}/mcp`
      return dialogWindow(
        h,
        { ...shared, title: t.agentTitle, hint: t.agentHint, className: "wide" },
        h.div.class("field").children(
          h.h3.class("with-brand").children(brandMark(h, "claude"), "Claude Code"),
          CopyBox(h, { key: "claude", props: { text: `claude mcp add --transport http aruvi ${address}` } }),
          h.p.class("setting-hint").children(t.claudeCodeHint)
        ),
        h.div.class("field").children(
          h.h3.class("with-brand").children(t.anyAgent, anyAgents.map((name) => brandMark(h, name))),
          CopyBox(h, { key: "any", props: { text: address } }),
          h.p.class("setting-hint").children(
            t.anyAgentHint,
            " ",
            h.a.attrs({ href: `${DOCS}/agents`, target: "_blank", rel: "noopener" }).children(t.agentGuide)
          )
        ),
        done
      )
    }
    case "token":
      return formDialog(
        h,
        { ...form, title: t.tokenPick, hint: t.tokenHint, submit: t.tokenMake },
        textField(h, {
          key: "token-name",
          label: t.tokenName,
          placeholder: t.tokenNamePlaceholder,
          takeFocus: true,
          value: model.text,
          onUpdate: (value) => ConnectionMessage.UpdatedText({ value })
        }),
        h.div.class("field").children(
          h.span.class("field-label").children(t.accessTitle),
          segmented(h, {
            key: "token-access",
            label: t.accessTitle,
            value: model.access,
            options: accessItems,
            onPick: (access) => access === null ? undefined : ConnectionMessage.PickedNewAccess({ access })
          })
        )
      )
    case "webhook":
      return formDialog(
        h,
        { ...form, title: t.webhookAdd, hint: t.webhookHint, submit: t.webhookAdd },
        textField(h, {
          key: "webhook-url",
          label: t.webhookUrl,
          type: "url",
          placeholder: "https://",
          takeFocus: true,
          value: model.text,
          onUpdate: (value) => ConnectionMessage.UpdatedText({ value })
        })
      )
    case "secret":
      return dialogWindow(
        h,
        { ...shared, title: model.making === "token" ? t.tokenMade : t.webhookMade, hint: t.secretHint },
        CopyBox(h, { key: "secret", props: { text: model.secret } }),
        done
      )
  }
}
