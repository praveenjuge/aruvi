import { Schema } from "effect"

/** Which AI jobs run. Each can be switched off to save the day's allowance. */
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
  /** When AI carries on, once the day's allowance on Cloudflare is used up. */
  pausedUntil: Schema.NullOr(Schema.Finite),
  jobs: AiJobs,
  usage: Schema.Array(AiUsage),
  /** Items waiting for AI, across every library. */
  pending: Schema.Finite
})
export type InstanceAi = typeof InstanceAi.Type
