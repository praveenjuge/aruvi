import { Schema } from "effect"

const tagName = Schema.String.check(Schema.isMaxLength(50))

export const RuleActions = Schema.Struct({
  addTags: Schema.optional(Schema.Array(tagName).check(Schema.isMaxLength(20))),
  folder: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
  pin: Schema.optional(Schema.Boolean),
  readLater: Schema.optional(Schema.Boolean),
  archive: Schema.optional(Schema.Boolean)
})
export type RuleActions = typeof RuleActions.Type

/**
 * When a new item matches `query`, written like a search such as
 * `site:github.com type:link`, Aruvi does `actions` to it, once.
 */
export const Rule = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  query: Schema.String,
  actions: RuleActions,
  enabled: Schema.Boolean,
  runs: Schema.Finite,
  createdAt: Schema.Finite
})
export type Rule = typeof Rule.Type

export const RuleInput = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)),
  query: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  actions: RuleActions,
  enabled: Schema.optional(Schema.Boolean)
})
export type RuleInput = typeof RuleInput.Type

export const RulePatch = Schema.Struct({
  name: Schema.optional(RuleInput.fields.name),
  query: Schema.optional(RuleInput.fields.query),
  actions: Schema.optional(RuleActions),
  enabled: Schema.optional(Schema.Boolean)
})
export type RulePatch = typeof RulePatch.Type

export const RuleRun = Schema.Struct({
  /** Items it acted on now. Items it acted on before are skipped. */
  items: Schema.Finite
})
export type RuleRun = typeof RuleRun.Type
