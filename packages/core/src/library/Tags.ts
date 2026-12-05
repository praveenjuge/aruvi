import { Effect, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { BadRequest, NotFound } from "@aruvi/api/Errors"
import { TagOrigin, type TagSummary } from "@aruvi/api/domain/Item"
import { decodeRows } from "../Database.ts"
import { type Caller, type ChangeRunner, makeRecorder, orDie, plural, quote } from "./Changes.ts"
import { selectItems } from "./Rows.ts"
import { reindexItems } from "./SearchIndex.ts"

const decodeTagCounts = decodeRows(Schema.Struct({ name: Schema.String, person_count: Schema.Finite, ai_count: Schema.Finite }))
const decodeTaggedItems = decodeRows(Schema.Struct({ item_id: Schema.String, added_by: TagOrigin }))

/** Tags are lowercase, trimmed and at most 50 characters. */
export const cleanTag = (tag: string) => tag.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 50)
export const cleanTags = (tags: ReadonlyArray<string> | undefined) =>
  [...new Set((tags ?? []).map(cleanTag).filter((tag) => tag !== ""))]

/**
 * A library's tags. A person's own tags and the ones AI added are kept apart,
 * and every change shows in the activity log and can be undone.
 */
export const makeTags = (sql: SqlClient.SqlClient, { change, notify }: ChangeRunner) => {
  const listTags = Effect.fn("Library.listTags")(function*(userId: string) {
    return yield* orDie(sql`
      SELECT t.name,
        SUM(CASE WHEN it.added_by = 'person' THEN 1 ELSE 0 END) AS person_count,
        SUM(CASE WHEN it.added_by = 'ai' THEN 1 ELSE 0 END) AS ai_count
      FROM tags t JOIN item_tags it ON it.tag_id = t.id JOIN items i ON i.id = it.item_id
      WHERE t.user_id = ${userId} AND i.state != 'trashed'
      GROUP BY t.id ORDER BY t.name
    `).pipe(Effect.flatMap(decodeTagCounts), Effect.map((rows) => rows.map((row): TagSummary => ({ name: row.name, personCount: row.person_count, aiCount: row.ai_count }))))
  })

  const taggedItems = (userId: string, name: string) =>
    orDie(sql`
      SELECT it.item_id, it.added_by FROM item_tags it JOIN tags t ON t.id = it.tag_id
      WHERE t.user_id = ${userId} AND t.name = ${name}
    `).pipe(
      Effect.flatMap(decodeTaggedItems),
      Effect.filterOrFail((rows) => rows.length > 0, () => new NotFound({ message: `There's no tag called ${quote(name)}.` }))
    )

  const promoteTag = Effect.fn("Library.promoteTag")(function*(caller: Caller, name: string) {
    const tag = cleanTag(name)
    const rows = yield* taggedItems(caller.userId, tag)
    const { change: result } = yield* change(caller, "promote-tag", (recorder) =>
      Effect.gen(function*() {
        for (const row of rows) if (row.added_by === "ai") yield* recorder.setTag(row.item_id, tag, "person")
        return { result: undefined, summary: `Made ${quote(tag)} one of your tags` }
      }))
    return result
  })

  const renameTag = Effect.fn("Library.renameTag")(function*(caller: Caller, from: string, to: string) {
    const source = cleanTag(from)
    const target = cleanTag(to)
    if (target === "") return yield* new BadRequest({ message: "A tag needs a name." })
    const rows = yield* taggedItems(caller.userId, source)
    if (source === target) return { activityId: null, summary: "Nothing changed" }
    // Merging into a tag an item already has: it stays the person's own if either one was.
    const existing = yield* orDie(sql`
      SELECT it.item_id, it.added_by FROM item_tags it JOIN tags t ON t.id = it.tag_id
      WHERE t.user_id = ${caller.userId} AND t.name = ${target}
    `).pipe(Effect.flatMap(decodeTaggedItems))
    const ownTarget = new Set(existing.filter((row) => row.added_by === "person").map((row) => row.item_id))
    const { change: result } = yield* change(caller, "rename-tag", (recorder) =>
      Effect.gen(function*() {
        for (const row of rows) {
          yield* recorder.setTag(row.item_id, target, ownTarget.has(row.item_id) ? "person" : row.added_by)
          yield* recorder.setTag(row.item_id, source, null)
        }
        return { result: undefined, summary: `Renamed the tag ${quote(source)} to ${quote(target)}` }
      }))
    return result
  })

  const deleteTag = Effect.fn("Library.deleteTag")(function*(caller: Caller, name: string) {
    const tag = cleanTag(name)
    const rows = yield* taggedItems(caller.userId, tag)
    const { change: result } = yield* change(caller, "delete-tag", (recorder) =>
      Effect.gen(function*() {
        for (const row of rows) yield* recorder.setTag(row.item_id, tag, null)
        return { result: undefined, summary: `Removed the tag ${quote(tag)} from ${plural(rows.length, "item")}` }
      }))
    return result
  })

  /** Adds tags by AI to an item, outside the activity log: they're marked as AI's and the person can drop them. */
  const addAiTags = Effect.fn("Library.addAiTags")(function*(userId: string, itemId: string, names: ReadonlyArray<string>) {
    yield* Effect.gen(function*() {
      const recorder = yield* makeRecorder(userId)
      const [item] = yield* selectItems(userId, [itemId])
      if (item === undefined) return
      for (const name of cleanTags(names)) {
        if (!item.tags.some((tag) => tag.name === name)) yield* recorder.setTag(itemId, name, "ai")
      }
      yield* reindexItems([itemId])
      return recorder
    }).pipe(
      sql.withTransaction,
      Effect.tap((recorder) => recorder === undefined ? Effect.void : notify(userId, recorder)),
      orDie
    )
  })

  return { listTags, promoteTag, renameTag, deleteTag, addAiTags }
}
