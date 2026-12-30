import { Schema } from "effect"

export const AiJobs = Schema.Struct({
  summaries: Schema.Boolean,
  tags: Schema.Boolean,
  captions: Schema.Boolean,
  embeddings: Schema.Boolean
})
export type AiJobs = typeof AiJobs.Type

export const defaultAiJobs: AiJobs = { summaries: true, tags: true, captions: true, embeddings: true }

export const AiUsage = Schema.Struct({
  kind: Schema.String,
  requests: Schema.Finite,
  tokens: Schema.Finite
})

export const InstanceAi = Schema.Struct({
  enabled: Schema.Boolean,
  pausedUntil: Schema.NullOr(Schema.Finite),
  jobs: AiJobs,
  usage: Schema.Array(AiUsage),
  pending: Schema.Finite
})
export type InstanceAi = typeof InstanceAi.Type
