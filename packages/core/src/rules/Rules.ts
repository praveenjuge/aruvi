import type { Rule, RuleActions, RuleInput, RulePatch, RuleRun } from "@aruvi/api/domain/Rule"
import { BadRequest, NotFound } from "@aruvi/api/Errors"
import { Array as Arr, Clock, Context, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { RuleActions as RuleActionsSchema } from "@aruvi/api/domain/Rule"
import { decodeRows, inList, newId } from "../Database.ts"
import { type Caller, orDie, quote } from "../library/Changes.ts"
import { type BulkPatch, Library } from "../library/Library.ts"
import { CHUNK } from "./Queue.ts"

const MAX_RULES = 50

const RuleRow = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  query: Schema.String,
  actions: Schema.fromJsonString(RuleActionsSchema),
  enabled: Schema.Finite,
  created_at: Schema.Finite,
  runs: Schema.Finite
})
const decodeRuleRows = decodeRows(RuleRow)

const toRule = (row: typeof RuleRow.Type): Rule => ({
  id: row.id,
  name: row.name,
  query: row.query,
  actions: row.actions,
  enabled: row.enabled === 1,
  runs: row.runs,
  createdAt: row.created_at
})

const toPatch = (actions: RuleActions): BulkPatch => ({
  addTags: actions.addTags,
  folderId: actions.folder,
  pinned: actions.pin === true ? true : undefined,
  readLater: actions.readLater === true ? true : undefined,
  archived: actions.archive === true ? true : undefined
})

const hasAction = (actions: RuleActions) =>
  (actions.addTags?.length ?? 0) > 0 || actions.folder !== undefined || actions.pin === true || actions.readLater === true ||
  actions.archive === true

const asRule = (rule: { name: string }): Caller => ({
  actor: { _tag: "System", name: `Rule ${quote(rule.name)}`, source: "rules" }
})

export class Rules extends Context.Service<Rules, {
  readonly list: Effect.Effect<ReadonlyArray<Rule>>
  readonly create: (caller: Caller, input: RuleInput) => Effect.Effect<Rule, BadRequest | NotFound>
  readonly update: (caller: Caller, id: string, patch: RulePatch) => Effect.Effect<Rule, BadRequest | NotFound>
  readonly remove: (caller: Caller, id: string) => Effect.Effect<void, NotFound>
  readonly run: (id: string) => Effect.Effect<RuleRun, BadRequest | NotFound>
  readonly apply: (itemIds: ReadonlyArray<string>) => Effect.Effect<void>
}>()("aruvi/Rules") {
  static readonly layer = Layer.effect(
    Rules,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const library = yield* Library

      const select = (id?: string) =>
        sql`
          SELECT r.id, r.name, r.query, r.actions, r.enabled, r.created_at,
            (SELECT COUNT(*) FROM rule_runs rr WHERE rr.rule_id = r.id) AS runs
          FROM rules r
          ${id === undefined ? sql`` : sql`WHERE r.id = ${id}`}
          ORDER BY r.created_at
        `.pipe(Effect.flatMap(decodeRuleRows), Effect.map((rows) => rows.map(toRule)), Effect.orDie)

      const one = Effect.fnUntraced(function*(id: string) {
        const [rule] = yield* select(id)
        if (rule === undefined) return yield* new NotFound({ message: "That rule doesn't exist." })
        return rule
      })

      /** Checks a rule's parts, and files into a folder by its id, so renaming the folder keeps the rule. */
      const prepare = Effect.fnUntraced(function*(query: string, actions: RuleActions) {
        if (query.trim() === "") return yield* new BadRequest({ message: "Say which items the rule is for." })
        if (!hasAction(actions)) return yield* new BadRequest({ message: "Choose at least one thing for the rule to do." })
        const folder = actions.folder === undefined || actions.folder.trim() === ""
          ? undefined
          : yield* library.resolveFolder(actions.folder)
        const addTags = actions.addTags?.map((tag) => tag.trim()).filter((tag) => tag !== "")
        return {
          query: query.trim(),
          actions: {
            ...(addTags === undefined || addTags.length === 0 ? {} : { addTags }),
            ...(folder === undefined || folder === null ? {} : { folder }),
            ...(actions.pin === true ? { pin: true } : {}),
            ...(actions.readLater === true ? { readLater: true } : {}),
            ...(actions.archive === true ? { archive: true } : {})
          } satisfies RuleActions
        }
      })

      const create = Effect.fn("Rules.create")(function*(caller: Caller, input: RuleInput) {
        const [count] = yield* orDie(sql<{ n: number }>`SELECT COUNT(*) AS n FROM rules`)
        if ((count?.n ?? 0) >= MAX_RULES) return yield* new BadRequest({ message: `You can have up to ${MAX_RULES} rules.` })
        const { query, actions } = yield* prepare(input.query, input.actions)
        const id = newId()
        const name = input.name.trim() || query
        yield* library.runChange(caller, "create-rule", (recorder) =>
          recorder.setAutomation("rules", id, {
            name,
            query,
            actions: JSON.stringify(actions),
            enabled: input.enabled === false ? 0 : 1,
            created_at: recorder.now,
            updated_at: recorder.now
          }).pipe(Effect.as({ result: undefined, summary: `Made the rule ${quote(name)}` })))
        return yield* one(id)
      })

      const update = Effect.fn("Rules.update")(function*(caller: Caller, id: string, patch: RulePatch) {
        const rule = yield* one(id)
        const { query, actions } = patch.query === undefined && patch.actions === undefined
          ? rule
          : yield* prepare(patch.query ?? rule.query, patch.actions ?? rule.actions)
        const name = patch.name?.trim() || rule.name
        const enabled = patch.enabled ?? rule.enabled
        yield* library.runChange(caller, "update-rule", (recorder) =>
          recorder.setAutomation("rules", id, { name, query, actions: JSON.stringify(actions), enabled: enabled ? 1 : 0, updated_at: recorder.now }).pipe(
            Effect.as({ result: undefined, summary: `${enabled === rule.enabled ? "Changed" : enabled ? "Switched on" : "Switched off"} the rule ${quote(name)}` })
          ))
        return yield* one(id)
      })

      const remove = Effect.fn("Rules.remove")(function*(caller: Caller, id: string) {
        const { name } = yield* one(id)
        yield* library.runChange(caller, "delete-rule", (recorder) =>
          Effect.as(recorder.setAutomation("rules", id, null), { result: undefined, summary: `Deleted the rule ${quote(name)}` }))
      })

      const act = Effect.fnUntraced(function*(rule: Rule, matched: ReadonlyArray<string>) {
        if (matched.length === 0) return 0
        const done = new Set(
          (yield* orDie(sql<{ item_id: string }>`
            SELECT item_id FROM rule_runs WHERE rule_id = ${rule.id} AND ${inList(sql, "item_id", matched)}
          `)).map((row) => row.item_id)
        )
        const fresh = matched.filter((id) => !done.has(id))
        if (fresh.length === 0) return 0
        yield* library.updateItems(asRule(rule), fresh, toPatch(rule.actions))
        const now = yield* Clock.currentTimeMillis
        yield* orDie(sql`
          INSERT OR IGNORE INTO rule_runs (rule_id, item_id, created_at)
          SELECT ${rule.id}, value, ${now} FROM json_each(${JSON.stringify(fresh)})
        `)
        return fresh.length
      })

      const run = Effect.fn("Rules.run")(function*(id: string) {
        const rule = yield* one(id)
        const ids = yield* library.searchIds({ query: rule.query })
        let items = 0
        for (const chunk of Arr.chunksOf(ids, CHUNK)) {
          items += yield* library.matching(rule.query, chunk).pipe(Effect.flatMap((matched) => act(rule, matched)))
        }
        return { items }
      })

      const apply = Effect.fn("Rules.apply")(function*(itemIds: ReadonlyArray<string>) {
        const rules = (yield* select()).filter((rule) => rule.enabled)
        // One rule at a time, in the order they were made, so a later rule sees what an earlier one did.
        for (const rule of rules) {
          for (const chunk of Arr.chunksOf(itemIds, CHUNK)) {
            yield* library.matching(rule.query, chunk).pipe(
              Effect.flatMap((matched) => act(rule, matched)),
              Effect.catch((error) => Effect.logWarning(`Rule ${quote(rule.name)} was skipped: ${error.message}`))
            )
          }
        }
      })

      return Rules.of({
        list: select(),
        create,
        update,
        remove,
        run,
        apply
      })
    })
  )
}
