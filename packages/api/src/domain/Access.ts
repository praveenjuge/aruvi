import { Schema } from "effect"

/** What a token or an agent may do: read the library, or read and change it. */
export const Access = Schema.Literals(["read", "write"])
export type Access = typeof Access.Type

/** A personal API token, for scripts, shortcuts and automations. Its secret shows once. */
export const ApiToken = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  access: Access,
  createdAt: Schema.Finite,
  lastUsedAt: Schema.NullOr(Schema.Finite)
})
export type ApiToken = typeof ApiToken.Type

export const NewApiToken = Schema.Struct({
  token: ApiToken,
  /** The token to send as `Authorization: Bearer …`. Aruvi keeps only its hash, so it can't be shown again. */
  secret: Schema.String
})

/** An address that gets each change to the library as a signed POST. */
export const Webhook = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  createdAt: Schema.Finite,
  lastAt: Schema.NullOr(Schema.Finite),
  /** The HTTP status of the last delivery, or `null` when it never reached the address. */
  lastStatus: Schema.NullOr(Schema.Finite),
  lastError: Schema.NullOr(Schema.String)
})
export type Webhook = typeof Webhook.Type

export const NewWebhook = Schema.Struct({
  webhook: Webhook,
  /** Signs each delivery: `x-aruvi-signature` is `sha256=` and the HMAC-SHA256 of the body in hex. Shown once. */
  secret: Schema.String
})

/** What a webhook receives, as JSON. */
export const WebhookDelivery = Schema.Struct({
  /** The activity entry's id. A retry sends the same id. */
  id: Schema.String,
  /** `change` for a new change, `undo` or `redo` when one is undone or redone, `test` from the Test button. */
  event: Schema.Literals(["change", "undo", "redo", "test"]),
  action: Schema.String,
  summary: Schema.String,
  reason: Schema.NullOr(Schema.String),
  actor: Schema.Struct({ kind: Schema.Literals(["person", "agent", "system"]), name: Schema.NullOr(Schema.String) }),
  items: Schema.Array(Schema.Struct({
    id: Schema.String,
    type: Schema.String,
    title: Schema.String,
    url: Schema.NullOr(Schema.String),
    state: Schema.String
  })),
  createdAt: Schema.Finite
})
export type WebhookDelivery = typeof WebhookDelivery.Type
