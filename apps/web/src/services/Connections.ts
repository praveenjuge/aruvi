import { Access, ApiToken, NewApiToken, NewWebhook, Webhook } from "@aruvi/api/domain/Access"
import { Effect, Schema } from "effect"
import { Reactivity } from "effect/reactivity"
import { Command, Query } from "effect/ui"
import { strings } from "../strings.ts"
import { ApiClient } from "./ApiClient.ts"
import { ChangeLog } from "./ChangeLog.ts"

const t = strings.settings

export class DisconnectAgent extends Command.Service<DisconnectAgent>()("aruvi/DisconnectAgent", {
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

export class SetAgentAccess extends Command.Service<SetAgentAccess>()("aruvi/SetAgentAccess", {
  args: { clientId: Schema.String, access: Access }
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

export class ListTokens extends Query.Service<ListTokens>()("aruvi/ListTokens", {
  success: Schema.Array(ApiToken),
  staleTime: "30 seconds",
  reactivityKeys: () => ["tokens"]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.account.tokens().pipe(Effect.orDie)
  }))
}

export class ListWebhooks extends Query.Service<ListWebhooks>()("aruvi/ListWebhooks", {
  success: Schema.Array(Webhook),
  staleTime: "30 seconds",
  reactivityKeys: () => ["webhooks"]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    return () => api.me.webhooks().pipe(Effect.orDie)
  }))
}

const Created = Schema.Struct({ secret: Schema.NullOr(Schema.String), error: Schema.NullOr(Schema.String) })
const created = Effect.match({
  onSuccess: ({ secret }: { readonly secret: string }) => ({ secret, error: null }),
  onFailure: (error: { readonly message?: string }) => ({ secret: null, error: error.message ?? strings.errors.generic })
})

export class CreateToken extends Command.Service<CreateToken>()("aruvi/CreateToken", {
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

export class DeleteToken extends Command.Service<DeleteToken>()("aruvi/DeleteToken", { args: { id: Schema.String } }) {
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

export class CreateWebhook extends Command.Service<CreateWebhook>()("aruvi/CreateWebhook", {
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

export class DeleteWebhook extends Command.Service<DeleteWebhook>()("aruvi/DeleteWebhook", { args: { id: Schema.String } }) {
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

export class TestWebhook extends Command.Service<TestWebhook>()("aruvi/TestWebhook", { args: { id: Schema.String } }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* ApiClient
    const reactivity = yield* Reactivity.Reactivity
    const changes = yield* ChangeLog
    return ({ id }) =>
      api.me.testWebhook({ params: { id } }).pipe(
        Effect.flatMap((hook) =>
          hook.lastError === null ? changes.notify(t.webhookTested(hook.lastStatus ?? 0)) : changes.notify(hook.lastError, "error")
        ),
        Effect.catch(() => changes.notify(strings.errors.generic, "error")),
        Effect.ensuring(reactivity.invalidate(["webhooks"]))
      )
  }))
}
