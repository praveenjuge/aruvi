import { Schema } from "effect"

export const ChatProvider = Schema.Literals(["openai", "anthropic", "openai-compatible", "workers-ai"])
export type ChatProvider = typeof ChatProvider.Type

export const EmbeddingProvider = Schema.Literals(["openai", "openai-compatible", "workers-ai"])
export type EmbeddingProvider = typeof EmbeddingProvider.Type

/** Which AI jobs run. Each can be switched off to save cost. */
export const AiJobs = Schema.Struct({
  summaries: Schema.Boolean,
  tags: Schema.Boolean,
  captions: Schema.Boolean,
  embeddings: Schema.Boolean
})
export type AiJobs = typeof AiJobs.Type

export const defaultAiJobs: AiJobs = { summaries: true, tags: true, captions: true, embeddings: true }

/** An AI setup as people see it. Keys are never sent back, only whether one is set. */
export const AiSetup = Schema.Struct({
  provider: ChatProvider,
  baseUrl: Schema.NullOr(Schema.String),
  chatModel: Schema.String,
  hasApiKey: Schema.Boolean,
  embedding: Schema.NullOr(Schema.Struct({
    provider: EmbeddingProvider,
    baseUrl: Schema.NullOr(Schema.String),
    model: Schema.String,
    dimensions: Schema.Finite,
    hasApiKey: Schema.Boolean
  }))
})
export type AiSetup = typeof AiSetup.Type

/** What someone sends to set up AI. A missing key keeps the stored one; an empty one clears it. */
export const AiSetupInput = Schema.Struct({
  provider: ChatProvider,
  baseUrl: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(500)))),
  chatModel: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  apiKey: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
  embedding: Schema.optional(Schema.NullOr(Schema.Struct({
    provider: EmbeddingProvider,
    baseUrl: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(500)))),
    model: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
    apiKey: Schema.optional(Schema.String.check(Schema.isMaxLength(500)))
  })))
})
export type AiSetupInput = typeof AiSetupInput.Type

export const AiUsage = Schema.Struct({
  kind: Schema.String,
  requests: Schema.Finite,
  tokens: Schema.Finite
})

export const InstanceAi = Schema.Struct({
  setup: Schema.NullOr(AiSetup),
  /** Whether Cloudflare's own AI is there, which only needs switching on or off. */
  builtIn: Schema.Boolean,
  /** When AI carries on, once the day's allowance on Cloudflare is used up. */
  pausedUntil: Schema.NullOr(Schema.Finite),
  jobs: AiJobs,
  usage: Schema.Array(AiUsage),
  /** Items waiting for AI, across every library. */
  pending: Schema.Finite
})
export type InstanceAi = typeof InstanceAi.Type
