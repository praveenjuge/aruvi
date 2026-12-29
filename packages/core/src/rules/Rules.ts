import type { Rule, RuleActions, RuleInput, RulePatch, RuleRun } from "@aruvi/api/domain/Rule"
import { BadRequest, NotFound } from "@aruvi/api/Errors"
import { Clock, Context, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { RuleActions as RuleActionsSchema } from "@aruvi/api/domain/Rule"
import { decodeRows, inList, newId } from "../Database.ts"
import { type Caller, orDie, quote } from "../library/Changes.ts"
import { type BulkPatch, Library } from "../library/Library.ts"

const MAX_RULES = 50
const CHUNK = 500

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

/** Aruvi acting for the person, as the rule, so the activity log says which rule did it. */
const asRule = (userId: string, rule: { name: string }): Caller => ({
  userId,
  actor: { _tag: "System", name: `Rule ${quote(rule.name)}`, source: "rules" }
})

/**
 * Rules: when a saved item matches a search, such as `site:github.com`, Aruvi
 * tags it, files it, pins it, puts it in Read later or archives it. Each rule
 * acts on an item once, so undoing what it did sticks. Every change it makes
 * is in the activity log under the rule's name and can be undone.
 */
export class Rules extends Context.Service<Rules, {
  readonly list: (userId: string) => Effect.Effect<ReadonlyArray<Rule>>
  readonly create: (userId: string, input: RuleInput) => Effect.Effect<Rule, BadRequest | NotFound>
  readonly update: (userId: string, id: string, patch: RulePatch) => Effect.Effect<Rule, BadRequest | NotFound>
  readonly remove: (userId: string, id: string) => Effect.Effect<void, NotFound>
  /** Runs a rule on every item in the library that it matches and hasn't acted on yet. */
  readonly run: (userId: string, id: string) => Effect.Effect<RuleRun, BadRequest | NotFound>
  /** Checks new or changed items against every rule that's on. Used by the rules job; safe to run twice. */
  readonly apply: (userId: string, itemIds: ReadonlyArray<string>) => Effect.Effect<void>
}>()("aruvi/Rules") {
  static readonly layer = Layer.effect(
    Rules,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const library = yield* Library

      const select = (userId: string, id?: string) =>
        sql`
          SELECT r.id, r.name, r.query, r.actions, r.enabled, r.created_at,
            (SELECT COUNT(*) FROM rule_runs rr WHERE rr.rule_id = r.id) AS runs
          FROM rules r
          WHERE r.user_id = ${userId} ${id === undefined ? sql`` : sql`AND r.id = ${id}`}
          ORDER BY r.created_at
        `.pipe(Effect.flatMap(decodeRuleRows), Effect.map((rows) => rows.map(toRule)), Effect.orDie)

      const one = Effect.fnUntraced(function*(userId: string, id: string) {
        const [rule] = yield* select(userId, id)
        if (rule === undefined) return yield* new NotFound({ message: "That rule doesn't exist." })
        return rule
      })

      /** Checks a rule's parts, and files into a folder by its id, so renaming the folder keeps the rule. */
      const prepare = Effect.fnUntraced(function*(userId: string, query: string, actions: RuleActions) {
        if (query.trim() === "") return yield* new BadRequest({ message: "Say which items the rule is for." })
        if (!hasAction(actions)) return yield* new BadRequest({ message: "Choose at least one thing for the rule to do." })
        const folder = actions.folder === undefined || actions.folder.trim() === ""
          ? undefined
          : yield* library.resolveFolder(userId, actions.folder)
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

      const create = Effect.fn("Rules.create")(function*(userId: string, input: RuleInput) {
        const [count] = yield* orDie(sql<{ n: number }>`SELECT COUNT(*) AS n FROM rules WHERE user_id = ${userId}`)
        if ((count?.n ?? 0) >= MAX_RULES) return yield* new BadRequest({ message: `You can have up to ${MAX_RULES} rules.` })
        const { query, actions } = yield* prepare(userId, input.query, input.actions)
        const id = newId()
        const now = yield* Clock.currentTimeMillis
        yield* orDie(sql`INSERT INTO rules ${
          sql.insert({
            id,
            user_id: userId,
            name: input.name.trim() || query,
            query,
            actions: JSON.stringify(actions),
            enabled: input.enabled === false ? 0 : 1,
            created_at: now,
            updated_at: now
          })
        }`)
        return yield* one(userId, id)
      })

      const update = Effect.fn("Rules.update")(function*(userId: string, id: string, patch: RulePatch) {
        const rule = yield* one(userId, id)
        const { query, actions } = patch.query === undefined && patch.actions === undefined
          ? rule
          : yield* prepare(userId, patch.query ?? rule.query, patch.actions ?? rule.actions)
        const now = yield* Clock.currentTimeMillis
        yield* orDie(sql`
          UPDATE rules SET
            name = ${patch.name?.trim() || rule.name},
            query = ${query},
            actions = ${JSON.stringify(actions)},
            enabled = ${(patch.enabled ?? rule.enabled) ? 1 : 0},
            updated_at = ${now}
          WHERE id = ${id} AND user_id = ${userId}
        `)
        return yield* one(userId, id)
      })

      const remove = Effect.fn("Rules.remove")(function*(userId: string, id: string) {
        yield* one(userId, id)
        yield* orDie(sql`DELETE FROM rules WHERE id = ${id} AND user_id = ${userId}`)
      })

      /** Acts on the items this rule matches and hasn't acted on yet, and remembers them. */
      const act = Effect.fnUntraced(function*(userId: string, rule: Rule, matched: ReadonlyArray<string>) {
        if (matched.length === 0) return 0
        const done = new Set(
          (yield* orDie(sql<{ item_id: string }>`
            SELECT item_id FROM rule_runs WHERE rule_id = ${rule.id} AND user_id = ${userId} AND ${inList(sql, "item_id", matched)}
          `)).map((row) => row.item_id)
        )
        const fresh = matched.filter((id) => !done.has(id))
        if (fresh.length === 0) return 0
        yield* library.updateItems(asRule(userId, rule), fresh, toPatch(rule.actions))
        const now = yield* Clock.currentTimeMillis
        yield* orDie(sql`
          INSERT OR IGNORE INTO rule_runs (rule_id, item_id, user_id, created_at)
          SELECT ${rule.id}, value, ${userId}, ${now} FROM json_each(${JSON.stringify(fresh)})
        `)
        return fresh.length
      })

      const chunks = <A>(all: ReadonlyArray<A>) =>
        Array.from({ length: Math.ceil(all.length / CHUNK) }, (_, n) => all.slice(n * CHUNK, (n + 1) * CHUNK))

      const run = Effect.fn("Rules.run")(function*(userId: string, id: string) {
        const rule = yield* one(userId, id)
        const ids = yield* library.searchIds(userId, { query: rule.query })
        let items = 0
        for (const chunk of chunks(ids)) {
          items += yield* library.matching(userId, rule.query, chunk).pipe(Effect.flatMap((matched) => act(userId, rule, matched)))
        }
        return { items }
      })

      const apply = Effect.fn("Rules.apply")(function*(userId: string, itemIds: ReadonlyArray<string>) {
        const rules = (yield* select(userId)).filter((rule) => rule.enabled)
        // One rule at a time, in the order they were made, so a later rule sees what an earlier one did.
        for (const rule of rules) {
          for (const chunk of chunks(itemIds)) {
            yield* library.matching(userId, rule.query, chunk).pipe(
              Effect.flatMap((matched) => act(userId, rule, matched)),
              Effect.catch((error) => Effect.logWarning(`Rule ${quote(rule.name)} was skipped: ${error.message}`))
            )
          }
        }
      })

      return Rules.of({
        list: (userId) => select(userId),
        create,
        update,
        remove,
        run,
        apply
      })
    })
  )
}
