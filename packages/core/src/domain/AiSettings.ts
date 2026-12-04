import { Schema } from "effect"

export const ChatProvider = Schema.Literals(["openai", "anthropic", "openai-compatible"])
export type ChatProvider = typeof ChatProvider.Type

export const EmbeddingProvider = Schema.Literals(["openai", "openai-compatible"])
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
    dimensions: Schema.Number,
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
  requests: Schema.Number,
  tokens: Schema.Number
})

export const InstanceAi = Schema.Struct({
  setup: Schema.NullOr(AiSetup),
  jobs: AiJobs,
  usage: Schema.Array(AiUsage),
  /** Items waiting for AI, across every library. */
  pending: Schema.Number
})
export type InstanceAi = typeof InstanceAi.Type

/** A person's own AI, or the instance default they use. */
export const MyAi = Schema.Struct({
  own: Schema.NullOr(AiSetup),
  usesDefault: Schema.Boolean,
  defaultAvailable: Schema.Boolean
})
export type MyAi = typeof MyAi.Type
