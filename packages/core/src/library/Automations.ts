import { Effect, Schema } from "effect"
import { SqlClient } from "effect/sql"

const Value = Schema.NullOr(Schema.Union([Schema.String, Schema.Finite]))
const Values = Schema.Record(Schema.String, Value)
type Values = typeof Values.Type

const Kind = Schema.Literals(["rules", "feeds"])
type Kind = typeof Kind.Type

/**
 * A rule or a feed as it was, `null` when it didn't exist. `past` is what a
 * deleted one had already acted on, so bringing it back doesn't repeat that.
 */
export const Automation = Schema.Struct({ kind: Kind, id: Schema.String, row: Schema.NullOr(Values), past: Schema.Array(Values) })
export type Automation = typeof Automation.Type

const kinds = {
  rules: {
    columns: ["name", "query", "actions", "enabled", "created_at", "updated_at"],
    past: { table: "rule_runs", owner: "rule_id", columns: ["item_id", "created_at"] }
  },
  feeds: {
    columns: ["url", "title", "folder_id", "read_later", "created_at"],
    past: { table: "feed_entries", owner: "feed_id", columns: ["entry_key", "saved", "created_at"] }
  }
} as const

// A feed chooses its entries' keys, and a log entry has to fit in one row.
const MAX_PAST = 2000
const MAX_PAST_LENGTH = 500_000

export const makeAutomationRecorder = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const before = new Map<string, Automation>()

  const pastOf = Effect.fnUntraced(function*(kind: Kind, id: string) {
    const { table, owner, columns } = kinds[kind].past
    const rows = yield* sql<Values>`
      SELECT ${sql.literal(columns.join(", "))} FROM ${sql(table)} WHERE ${sql(owner)} = ${id} ORDER BY created_at DESC LIMIT ${MAX_PAST}
    `
    let length = 0
    return rows.filter((row) => (length += JSON.stringify(row).length) <= MAX_PAST_LENGTH)
  })

  const bringBack = Effect.fnUntraced(function*(kind: Kind, id: string, past: ReadonlyArray<Values>) {
    const { table, owner, columns } = kinds[kind].past
    yield* sql`
      INSERT OR IGNORE INTO ${sql(table)} (${sql(owner)}, ${sql.literal(columns.join(", "))})
      SELECT ${id}, ${sql.literal(columns.map((column) => `value ->> '${column}'`).join(", "))} FROM json_each(${JSON.stringify(past)})
      ${kind === "rules" ? sql`WHERE value ->> 'item_id' IN (SELECT id FROM items)` : sql``}
    `
  })

  /** Makes, changes or, with `null`, deletes one. */
  const set = Effect.fnUntraced(function*(kind: Kind, id: string, fields: Values | null, past: ReadonlyArray<Values> = []) {
    const [row] = yield* sql<Values>`SELECT ${sql.literal(kinds[kind].columns.join(", "))} FROM ${sql(kind)} WHERE id = ${id}`
    if (row === undefined && fields === null) return
    if (row !== undefined && fields !== null && Object.entries(fields).every(([column, value]) => column === "updated_at" || row[column] === value)) return
    const key = `${kind}:${id}`
    if (!before.has(key)) before.set(key, { kind, id, row: row ?? null, past: fields === null ? yield* pastOf(kind, id) : [] })
    if (fields === null) {
      yield* sql`DELETE FROM ${sql(kind)} WHERE id = ${id}`
    } else if (row === undefined) {
      yield* sql`INSERT INTO ${sql(kind)} ${sql.insert({ id, ...fields })}`
      if (past.length > 0) yield* bringBack(kind, id, past)
    } else {
      yield* sql`UPDATE ${sql(kind)} SET ${sql.update({ ...fields })} WHERE id = ${id}`
    }
  })

  /** Puts one back as it was, as far as what it needs is still there. */
  const restore = Effect.fnUntraced(function*({ kind, id, row, past }: Automation) {
    if (row === null || kind === "rules") return yield* set(kind, id, row, past)
    // Followed again since, so there's nothing to bring back.
    const taken = yield* sql`SELECT 1 FROM feeds WHERE url = ${row["url"] ?? null} AND id != ${id}`
    if (taken.length > 0) return
    const folder = yield* sql`SELECT 1 FROM folders WHERE id = ${row["folder_id"] ?? null}`
    yield* set(kind, id, folder.length > 0 ? row : { ...row, folder_id: null }, past)
  })

  return { set, restore, before: () => [...before.values()] }
})
