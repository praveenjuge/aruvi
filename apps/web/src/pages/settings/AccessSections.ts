import { ApiToken, NewApiToken, NewWebhook, Webhook } from "@aruvi/api/domain/Access"
import { Effect, Layer, Schema } from "effect"
import { AsyncResult, Reactivity } from "effect/reactivity"
import { Command, Component, Query, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { textField } from "../../components/Controls.ts"
import { emptyState } from "../../components/EmptyState.ts"
import { icon } from "../../components/Icons.ts"
import { SelectMenu } from "../../components/SelectMenu.ts"
import { timeView } from "../../components/Time.ts"
import { ApiClient } from "../../services/ApiClient.ts"
import { ChangeLog } from "../../services/ChangeLog.ts"
import { CopyText } from "../../services/Commands.ts"
import { strings } from "../../strings.ts"

const t = strings.settings

const accessItems = [{ value: "write", label: t.accessWrite }, { value: "read", label: t.accessRead }]
const Access = Schema.Literals(["read", "write"])

class ListTokens extends Query.Service<ListTokens>()("aruvi/ListTokens", {
  success: Schema.Array(ApiToken),
  staleTime: "30 seconds",
  reactivityKeys: () => ["tokens"]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.account.tokens().pipe(Effect.orDie)
  }))
}

class ListWebhooks extends Query.Service<ListWebhooks>()("aruvi/ListWebhooks", {
  success: Schema.Array(Webhook),
  staleTime: "30 seconds",
  reactivityKeys: () => ["webhooks"]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.me.webhooks().pipe(Effect.orDie)
  }))
}

/** The secret a new token or webhook shows once, or the error that stopped it. */
const Created = Schema.Struct({ secret: Schema.NullOr(Schema.String), error: Schema.NullOr(Schema.String) })
const created = Effect.match({
  onSuccess: ({ secret }: { readonly secret: string }) => ({ secret, error: null }),
  onFailure: (error: { readonly message?: string }) => ({ secret: null, error: error.message ?? strings.errors.generic })
})

class CreateToken extends Command.Service<CreateToken>()("aruvi/CreateToken", {
  args: { name: Schema.String, access: Access },
  success: Created
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    return ({ name, access }) =>
      api.account.createToken({ payload: { name, access } }).pipe(
        Effect.tap(() => reactivity.invalidate(["tokens"])),
        Effect.map((made: typeof NewApiToken.Type) => made),
        created
      )
  }))
}

class DeleteToken extends Command.Service<DeleteToken>()("aruvi/DeleteToken", { args: { id: Schema.String } }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ id }) =>
      api.account.deleteToken({ params: { id } }).pipe(
        Effect.andThen(changes.notify(t.tokenDeleted)),
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.ensuring(reactivity.invalidate(["tokens"]))
      )
  }))
}

class CreateWebhook extends Command.Service<CreateWebhook>()("aruvi/CreateWebhook", {
  args: { url: Schema.String },
  success: Created
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    return ({ url }) =>
      api.me.createWebhook({ payload: { url } }).pipe(
        Effect.tap(() => reactivity.invalidate(["webhooks"])),
        Effect.map((made: typeof NewWebhook.Type) => made),
        created
      )
  }))
}

class DeleteWebhook extends Command.Service<DeleteWebhook>()("aruvi/DeleteWebhook", { args: { id: Schema.String } }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ id }) =>
      api.me.deleteWebhook({ params: { id } }).pipe(
        Effect.andThen(changes.notify(t.webhookRemoved)),
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.ensuring(reactivity.invalidate(["webhooks"]))
      )
  }))
}

class TestWebhook extends Command.Service<TestWebhook>()("aruvi/TestWebhook", { args: { id: Schema.String } }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ id }) =>
      api.me.testWebhook({ params: { id } }).pipe(
        Effect.flatMap((hook) =>
          hook.lastError === null ? changes.notify(t.webhookAnswered(hook.lastStatus ?? 0)) : changes.notify(hook.lastError, "error")
        ),
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.ensuring(reactivity.invalidate(["webhooks"]))
      )
  }))
}

/** A secret shown once, with a button that copies it. */
export const secretBox = <M>(h: Html.H<M>, secret: string, hint: string, copy: M) =>
  h.div.class("secret-box").attr("role", "status").children(
    h.p.class("setting-hint").children(hint),
    h.div.class("inline-form").children(
      h.code.class("secret-value").children(secret),
      h.button.class("button", "small").attr("type", "button").on("click", copy).children(icon(h, "copy"), t.copy)
    )
  )

const TokensMessage = UiSchema.TaggedEnum({
  UpdatedName: { value: Schema.String },
  PickedAccess: { value: Schema.String },
  ClickedMake: {},
  Made: { secret: Schema.NullOr(Schema.String), error: Schema.NullOr(Schema.String) },
  ClickedCopy: {},
  ClickedDelete: { id: Schema.String }
})

/** Personal API tokens: make one, see when each was used, delete it. */
export const TokensSection = Html.component({
  name: "TokensSection",
  model: Schema.Struct({ name: Schema.String, access: Access, secret: Schema.NullOr(Schema.String), error: Schema.NullOr(Schema.String) }),
  message: TokensMessage,
  queries: { tokens: { query: ListTokens, args: () => ({}) } }
}).make({
  init: () => ({ name: "", access: "write" as const, secret: null, error: null }),
  update: {
    UpdatedName: ($, { value }) => $.evolve({ name: value }),
    PickedAccess: ($, { value }) => $.evolve({ access: value === "read" ? "read" : "write" }),
    ClickedMake: ($) =>
      $.evolve({ error: null, secret: null }).run(
        CreateToken.make({ name: $.model.name.trim(), access: $.model.access }).pipe(Command.map((made) => TokensMessage.Made(made)))
      ),
    Made: ($, { secret, error }) => $.evolve({ secret, error, name: error === null ? "" : $.model.name }),
    ClickedCopy: ($) => $.model.secret === null ? $ : $.run(CopyText.make({ text: $.model.secret, done: t.copied })),
    ClickedDelete: ($, { id }) => $.run(DeleteToken.make({ id }))
  },
  view: (h, model) => {
    const busy = h.isRunning(CreateToken) || h.isRunning(DeleteToken)
    return h.section.class("card-section").attr("aria-labelledby", "tokens-title").children(
      h.div.class("section-intro").children(h.h2.id("tokens-title").children(t.tokens), h.p.class("setting-hint").children(t.tokensHint)),
      AsyncResult.match(h.queries.tokens, {
        onInitial: () => h.p.class("muted").children(strings.loading),
        onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
        onSuccess: ({ value }) =>
          value.length === 0
            ? emptyState(h, { icon: "key", title: t.noTokens, hint: t.noTokensHint })
            : h.ul.class("plain-list").children(value.map((token) =>
              h.li.key(token.id).class("plain-row").children(
                h.span.class("row-icon").children(icon(h, "key")),
                h.span.class("setting-text").children(
                  h.span.class("setting-title").children(token.name),
                  h.span.class("setting-hint").children(
                    token.access === "read" ? t.accessRead : t.accessWrite,
                    " · ",
                    token.lastUsedAt === null ? t.neverUsed : h.span(t.lastUsed, " ", timeView(h, token.lastUsedAt))
                  )
                ),
                h.button.class("button", "small", "danger").attrs({ type: "button", "aria-label": t.deleteToken(token.name) })
                  .disabled(busy).on("click", TokensMessage.ClickedDelete({ id: token.id })).children(t.remove)
              )
            ))
      }),
      model.secret !== null && secretBox(h, model.secret, t.newSecret, TokensMessage.ClickedCopy()),
      h.form.class("inline-form").on("submit", TokensMessage.ClickedMake()).children(
        textField(h, {
          key: "token-name",
          label: t.tokenName,
          hideLabel: true,
          placeholder: t.tokenNamePlaceholder,
          value: model.name,
          onUpdate: (value) => TokensMessage.UpdatedName({ value })
        }),
        SelectMenu(h, {
          key: "token-access",
          props: { label: t.access, hideLabel: true, value: model.access, items: accessItems },
          onEmit: { Picked: ({ value }) => TokensMessage.PickedAccess({ value }) }
        }),
        h.button.class("button").attr("type", "submit").disabled(busy || model.name.trim() === "").children(icon(h, "plus"), t.makeToken)
      ),
      model.error !== null && h.p.class("notice", "error").attr("role", "alert").children(model.error)
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(ListTokens.layer, CreateToken.layer, DeleteToken.layer, CopyText.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)

const WebhooksMessage = UiSchema.TaggedEnum({
  UpdatedUrl: { value: Schema.String },
  ClickedAdd: {},
  Added: { secret: Schema.NullOr(Schema.String), error: Schema.NullOr(Schema.String) },
  ClickedCopy: {},
  ClickedTest: { id: Schema.String },
  ClickedRemove: { id: Schema.String }
})

const webhookStatus = <M>(h: Html.H<M>, hook: Webhook) =>
  hook.lastAt === null
    ? t.webhookNotSent
    : h.span(hook.lastError ?? t.webhookAnswered(hook.lastStatus ?? 0), " · ", timeView(h, hook.lastAt))

/** Webhooks: add an address, see how the last delivery went, test it, remove it. */
export const WebhooksSection = Html.component({
  name: "WebhooksSection",
  model: Schema.Struct({ url: Schema.String, secret: Schema.NullOr(Schema.String), error: Schema.NullOr(Schema.String) }),
  message: WebhooksMessage,
  queries: { webhooks: { query: ListWebhooks, args: () => ({}) } }
}).make({
  init: () => ({ url: "", secret: null, error: null }),
  update: {
    UpdatedUrl: ($, { value }) => $.evolve({ url: value }),
    ClickedAdd: ($) =>
      $.evolve({ error: null, secret: null }).run(
        CreateWebhook.make({ url: $.model.url.trim() }).pipe(Command.map((made) => WebhooksMessage.Added(made)))
      ),
    Added: ($, { secret, error }) => $.evolve({ secret, error, url: error === null ? "" : $.model.url }),
    ClickedCopy: ($) => $.model.secret === null ? $ : $.run(CopyText.make({ text: $.model.secret, done: t.copied })),
    ClickedTest: ($, { id }) => $.run(TestWebhook.make({ id })),
    ClickedRemove: ($, { id }) => $.run(DeleteWebhook.make({ id }))
  },
  view: (h, model) => {
    const busy = h.isRunning(CreateWebhook) || h.isRunning(DeleteWebhook) || h.isRunning(TestWebhook)
    return h.section.class("card-section").attr("aria-labelledby", "webhooks-title").children(
      h.div.class("section-intro").children(h.h2.id("webhooks-title").children(t.webhooks), h.p.class("setting-hint").children(t.webhooksHint)),
      AsyncResult.match(h.queries.webhooks, {
        onInitial: () => h.p.class("muted").children(strings.loading),
        onFailure: () => h.p.class("notice", "error").children(strings.errors.generic),
        onSuccess: ({ value }) =>
          value.length === 0
            ? emptyState(h, { icon: "plug", title: t.noWebhooks, hint: t.noWebhooksHint })
            : h.ul.class("plain-list").children(value.map((hook) =>
              h.li.key(hook.id).class("plain-row").children(
                h.span.class("row-icon").children(icon(h, "plug")),
                h.span.class("setting-text").children(
                  h.span.class("setting-title").children(hook.url),
                  h.span.class("setting-hint").children(webhookStatus(h, hook))
                ),
                h.button.class("button", "small").attrs({ type: "button", "aria-label": t.testWebhook(hook.url) })
                  .disabled(busy).on("click", WebhooksMessage.ClickedTest({ id: hook.id })).children(t.test),
                h.button.class("button", "small", "danger").attrs({ type: "button", "aria-label": t.removeWebhook(hook.url) })
                  .disabled(busy).on("click", WebhooksMessage.ClickedRemove({ id: hook.id })).children(t.remove)
              )
            ))
      }),
      model.secret !== null && secretBox(h, model.secret, t.webhookSecretHint, WebhooksMessage.ClickedCopy()),
      h.form.class("inline-form").on("submit", WebhooksMessage.ClickedAdd()).children(
        textField(h, {
          key: "webhook-url",
          label: t.webhookUrl,
          hideLabel: true,
          type: "url",
          placeholder: "https://",
          value: model.url,
          onUpdate: (value) => WebhooksMessage.UpdatedUrl({ value })
        }),
        h.button.class("button").attr("type", "submit").disabled(busy || model.url.trim() === "").children(icon(h, "plus"), t.addWebhook)
      ),
      model.error !== null && h.p.class("notice", "error").attr("role", "alert").children(model.error)
    )
  }
}).pipe(
  Component.provide(
    Layer.mergeAll(ListWebhooks.layer, CreateWebhook.layer, DeleteWebhook.layer, TestWebhook.layer, CopyText.layer).pipe(
      Layer.provide(ChangeLog.layer),
      Layer.provide(ApiClient.layer)
    )
  )
)
