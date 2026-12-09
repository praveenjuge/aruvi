import { Effect, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { BadRequest, NotFound } from "@aruvi/api/Errors"
import { type TagCleanup, TagOrigin, type TagSummary } from "@aruvi/api/domain/Item"
import { decodeRows } from "../Database.ts"
import { type Caller, type ChangeRunner, makeRecorder, orDie, plural, quote } from "./Changes.ts"
import { selectItems } from "./Rows.ts"
import { reindexItems } from "./SearchIndex.ts"

const decodeTagCounts = decodeRows(Schema.Struct({ name: Schema.String, person_count: Schema.Finite, ai_count: Schema.Finite }))
const decodeTaggedItems = decodeRows(Schema.Struct({ item_id: Schema.String, added_by: TagOrigin }))

/**
 * Tags are lowercase, trimmed and at most 50 characters. A `/` nests one
 * tag in another, as in `dev/rust`, without spaces or empty parts around it.
 */
export const cleanTag = (tag: string) =>
  tag.trim().toLowerCase().replace(/\s+/g, " ").split("/").map((part) => part.trim()).filter((part) => part !== "").join("/").slice(0, 50)
    .replace(/\/+$/, "")
export const cleanTags = (tags: ReadonlyArray<string> | undefined) =>
  [...new Set((tags ?? []).map(cleanTag).filter((tag) => tag !== ""))]

/** What two tags that mean the same thing share: no spaces or dashes, and no plural ending. */
const tagKey = (name: string) => {
  const flat = name.replace(/[^\p{L}\p{N}+#]/gu, "")
  if (flat.length > 4 && flat.endsWith("ies")) return `${flat.slice(0, -3)}y`
  if (flat.length > 3 && flat.endsWith("s") && !flat.endsWith("ss")) return flat.slice(0, -1)
  return flat
}

/** Whether two long words are one typo apart: a letter added, dropped, changed or swapped. */
const oneTypoApart = (a: string, b: string) => {
  if (a.length < 6 || b.length < 6 || Math.abs(a.length - b.length) > 1 || a === b) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  if (a.length === b.length) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)
  }
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1)
}

const uses = (tag: TagSummary) => tag.personCount + tag.aiCount

/** Groups tags that look like one tag, and finds the ones on a single item. */
export const findTagCleanup = (tags: ReadonlyArray<TagSummary>): TagCleanup => {
  const keys = tags.map((tag) => tagKey(tag.name))
  const parent = tags.map((_, i) => i)
  const root = (i: number): number => parent[i] === i ? i : (parent[i] = root(parent[i]!))
  for (let i = 0; i < tags.length; i++) {
    for (let j = i + 1; j < tags.length; j++) {
      if (keys[i] === keys[j] || oneTypoApart(keys[i]!, keys[j]!)) parent[root(j)] = root(i)
    }
  }
  const groups = new Map<number, Array<TagSummary>>()
  tags.forEach((tag, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), tag]))
  // The tag to keep comes first: your own over AI's, then the most used,
  // then the spelling most of the group shares, then the shortest.
  const spellings = new Map<string, number>()
  for (const key of keys) spellings.set(key, (spellings.get(key) ?? 0) + 1)
  const shared = (tag: TagSummary) => spellings.get(tagKey(tag.name)) ?? 0
  const rank = (a: TagSummary, b: TagSummary) =>
    Number(b.personCount > 0) - Number(a.personCount > 0) || uses(b) - uses(a) || shared(b) - shared(a) ||
    a.name.length - b.name.length || a.name.localeCompare(b.name)
  const similar = [...groups.values()].filter((group) => group.length > 1).map((group) => group.sort(rank))
  const grouped = new Set(similar.flat().map((tag) => tag.name))
  return {
    similar: similar.sort((a, b) => a[0]!.name.localeCompare(b[0]!.name)),
    rare: tags.filter((tag) => uses(tag) === 1 && !grouped.has(tag.name))
  }
}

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

  /** Moves every tag in `from` onto `into`, as one change. Renaming is merging one tag. */
  const mergeTags = Effect.fn("Library.mergeTags")(function*(caller: Caller, from: ReadonlyArray<string>, into: string) {
    const target = cleanTag(into)
    if (target === "") return yield* new BadRequest({ message: "A tag needs a name." })
    const sources = cleanTags(from).filter((name) => name !== target)
    if (sources.length === 0) {
      if (from.length > 0) yield* taggedItems(caller.userId, cleanTag(from[0]!))
      return { activityId: null, summary: "Nothing changed" }
    }
    // Renaming one tag takes its nested tags along: `dev` to `code` makes `dev/rust` into `code/rust`.
    const nested = sources.length === 1 && !target.startsWith(`${sources[0]}/`)
      ? (yield* listTags(caller.userId)).map((tag) => tag.name).filter((name) => name.startsWith(`${sources[0]}/`))
      : []
    const pairs = [
      ...sources.map((name) => ({ name, into: target })),
      ...nested.map((name) => ({ name, into: cleanTag(`${target}${name.slice(sources[0]!.length)}`) }))
    ]
    const moving = yield* Effect.forEach(pairs, (pair) => Effect.map(taggedItems(caller.userId, pair.name), (rows) => ({ ...pair, rows })))
    // Merging into a tag an item already has: it stays the person's own if any one was.
    const origins = new Map<string, Map<string, "person" | "ai">>()
    for (const into of new Set(pairs.map((pair) => pair.into))) {
      const existing = yield* orDie(sql`
        SELECT it.item_id, it.added_by FROM item_tags it JOIN tags t ON t.id = it.tag_id
        WHERE t.user_id = ${caller.userId} AND t.name = ${into}
      `).pipe(Effect.flatMap(decodeTaggedItems))
      origins.set(into, new Map(existing.map((row) => [row.item_id, row.added_by])))
    }
    for (const { into, rows } of moving) {
      const origin = origins.get(into)!
      for (const row of rows) if (origin.get(row.item_id) !== "person") origin.set(row.item_id, row.added_by)
    }
    const { change: result } = yield* change(caller, sources.length === 1 ? "rename-tag" : "merge-tags", (recorder) =>
      Effect.gen(function*() {
        for (const { name, into, rows } of moving) {
          for (const row of rows) {
            yield* recorder.setTag(row.item_id, into, origins.get(into)!.get(row.item_id)!)
            yield* recorder.setTag(row.item_id, name, null)
          }
        }
        return {
          result: undefined,
          summary: sources.length === 1
            ? `Renamed the tag ${quote(sources[0]!)} to ${quote(target)}`
            : `Merged ${plural(sources.length, "tag")} into ${quote(target)}`
        }
      }))
    return result
  })

  const renameTag = (caller: Caller, from: string, to: string) => mergeTags(caller, [from], to)

  /** Takes tags off every item, as one change. */
  const deleteTags = Effect.fn("Library.deleteTags")(function*(caller: Caller, names: ReadonlyArray<string>) {
    const tags = cleanTags(names)
    const found = yield* Effect.forEach(tags, (name) => Effect.map(taggedItems(caller.userId, name), (rows) => ({ name, rows })))
    const items = new Set(found.flatMap(({ rows }) => rows.map((row) => row.item_id)))
    const { change: result } = yield* change(caller, "delete-tag", (recorder) =>
      Effect.gen(function*() {
        for (const { name, rows } of found) for (const row of rows) yield* recorder.setTag(row.item_id, name, null)
        return {
          result: undefined,
          summary: found.length === 1
            ? `Removed the tag ${quote(found[0]!.name)} from ${plural(items.size, "item")}`
            : `Removed ${plural(found.length, "tag")} from ${plural(items.size, "item")}`
        }
      }))
    return result
  })

  const deleteTag = (caller: Caller, name: string) => deleteTags(caller, [name])

  const tagCleanup = Effect.fn("Library.tagCleanup")(function*(userId: string) {
    return findTagCleanup(yield* listTags(userId))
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

  return { listTags, tagCleanup, promoteTag, renameTag, mergeTags, deleteTag, deleteTags, addAiTags }
}
