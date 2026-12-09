import { BadRequest, NotFound } from "@aruvi/api/Errors"
import type { ChangeResult, Highlight, HighlightPage, Item } from "@aruvi/api/domain/Item"
import { ItemType } from "@aruvi/api/domain/Item"
import { Effect, Schema } from "effect"
import type { SqlClient } from "effect/sql"
import { decodeRows, newId } from "../Database.ts"
import { type Caller, type ChangeRunner, itemLabel, orDie, quote } from "./Changes.ts"

const MAX_QUOTE = 5_000
const MAX_NOTE = 10_000
const MAX_PER_ITEM = 500

const decodeHighlights = decodeRows(Schema.Struct({
  id: Schema.String,
  item_id: Schema.String,
  quote: Schema.String,
  prefix: Schema.String,
  note: Schema.String,
  created_at: Schema.Finite
}))
const decodeWithItems = decodeRows(Schema.Struct({
  id: Schema.String,
  item_id: Schema.String,
  quote: Schema.String,
  prefix: Schema.String,
  note: Schema.String,
  created_at: Schema.Finite,
  title: Schema.String,
  url: Schema.NullOr(Schema.String),
  type: ItemType
}))

const toHighlight = (row: { id: string; item_id: string; quote: string; prefix: string; note: string; created_at: number }): Highlight => ({
  id: row.id,
  itemId: row.item_id,
  quote: row.quote,
  prefix: row.prefix,
  note: row.note,
  createdAt: row.created_at
})

/** A passage cut short for a change summary. */
const excerpt = (text: string) => quote(text.replace(/\s+/g, " ").trim())

export interface NewHighlight {
  readonly quote: string
  /** A little of the text just before it, so the same words elsewhere on the page aren't marked instead. */
  readonly prefix?: string | undefined
  readonly note?: string | undefined
}

/**
 * Highlights: passages marked in an item's text, each with a note. Every
 * change goes through the activity log and can be undone.
 */
export const makeHighlights = (
  sql: SqlClient.SqlClient,
  runner: ChangeRunner,
  loadOne: (userId: string, id: string) => Effect.Effect<Item, NotFound>
) => {
  const { change } = runner

  const forItem = (userId: string, itemId: string) =>
    orDie(sql`
      SELECT id, item_id, quote, prefix, note, created_at FROM highlights
      WHERE user_id = ${userId} AND item_id = ${itemId} ORDER BY created_at, id
    `.pipe(Effect.flatMap(decodeHighlights), Effect.map((rows) => rows.map(toHighlight))))

  const one = Effect.fnUntraced(function*(userId: string, id: string) {
    const [row] = yield* orDie(sql`
      SELECT id, item_id, quote, prefix, note, created_at FROM highlights WHERE user_id = ${userId} AND id = ${id}
    `.pipe(Effect.flatMap(decodeHighlights)))
    if (row === undefined) return yield* new NotFound({ message: "That highlight doesn't exist." })
    return row
  })

  const add = Effect.fn("Library.addHighlight")(function*(caller: Caller, itemId: string, input: NewHighlight) {
    const item = yield* loadOne(caller.userId, itemId)
    const text = input.quote.trim()
    if (text === "") return yield* new BadRequest({ message: "Choose some text to highlight." })
    if (text.length > MAX_QUOTE) return yield* new BadRequest({ message: `A highlight can be at most ${MAX_QUOTE} characters.` })
    if ((input.note?.length ?? 0) > MAX_NOTE) return yield* new BadRequest({ message: "That note is too long." })
    const [count] = yield* orDie(sql<{ n: number }>`SELECT COUNT(*) AS n FROM highlights WHERE item_id = ${item.id} AND user_id = ${caller.userId}`)
    if ((count?.n ?? 0) >= MAX_PER_ITEM) return yield* new BadRequest({ message: `An item can have up to ${MAX_PER_ITEM} highlights.` })
    const id = newId()
    const { result, change: changeResult } = yield* change(caller, "highlight", (recorder) =>
      Effect.gen(function*() {
        const row = {
          id,
          item_id: item.id,
          quote: text,
          prefix: (input.prefix ?? "").slice(-200),
          note: input.note?.trim() ?? "",
          created_at: recorder.now
        }
        yield* recorder.setHighlight(id, item.id, row)
        return { result: toHighlight(row), summary: `Highlighted ${excerpt(text)} in ${itemLabel(item)}` }
      }))
    return { highlight: result, change: changeResult }
  })

  const update = Effect.fn("Library.updateHighlight")(function*(caller: Caller, id: string, input: { note: string }) {
    if (input.note.length > MAX_NOTE) return yield* new BadRequest({ message: "That note is too long." })
    const row = yield* one(caller.userId, id)
    const note = input.note.trim()
    const { change: changeResult } = yield* change(caller, "highlight", (recorder) =>
      Effect.gen(function*() {
        if (note !== row.note) yield* recorder.setHighlight(id, row.item_id, { ...row, note })
        return {
          result: undefined,
          summary: note === "" ? `Cleared the note on ${excerpt(row.quote)}` : `Noted ${excerpt(row.quote)}`
        }
      }))
    return { highlight: toHighlight({ ...row, note }), change: changeResult }
  })

  const remove = Effect.fn("Library.deleteHighlight")(function*(caller: Caller, id: string) {
    const row = yield* one(caller.userId, id)
    const { change: changeResult } = yield* change(caller, "highlight", (recorder) =>
      recorder.setHighlight(id, row.item_id, null).pipe(
        Effect.as({ result: undefined, summary: `Removed the highlight ${excerpt(row.quote)}` })
      ))
    return changeResult satisfies ChangeResult
  })

  /** Highlights across the library, newest first, with their items. Trashed items are left out. */
  const list = Effect.fn("Library.listHighlights")(function*(
    userId: string,
    input: { itemId?: string | undefined; offset?: number | undefined; limit?: number | undefined; random?: boolean | undefined }
  ) {
    const offset = Math.max(input.offset ?? 0, 0)
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 200)
    const itemId = input.itemId === undefined ? undefined : (yield* loadOne(userId, input.itemId)).id
    const rows = yield* orDie(sql`
      SELECT h.id, h.item_id, h.quote, h.prefix, h.note, h.created_at, i.title, i.url, i.type
      FROM highlights h JOIN items i ON i.id = h.item_id
      WHERE h.user_id = ${userId} AND i.state != 'trashed' ${itemId === undefined ? sql`` : sql`AND h.item_id = ${itemId}`}
      ORDER BY ${input.random === true ? sql`random()` : sql`h.created_at DESC, h.id`}
      LIMIT ${limit + 1} OFFSET ${input.random === true ? 0 : offset}
    `.pipe(Effect.flatMap(decodeWithItems)))
    return {
      highlights: rows.slice(0, limit).map((row) => ({ ...toHighlight(row), item: { title: row.title, url: row.url, type: row.type } })),
      nextOffset: rows.length > limit && input.random !== true ? offset + limit : null
    } satisfies HighlightPage
  })

  return { forItem, add, update, remove, list }
}
