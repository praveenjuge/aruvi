import type { Share, ShareInput, ShareKind } from "@aruvi/api/domain/Feed"
import type { Highlight, Item } from "@aruvi/api/domain/Item"
import { BadRequest, NotFound } from "@aruvi/api/Errors"
import { Clock, Context, Effect, Layer, Schema } from "effect"
import { Base64Url } from "effect/encoding"
import { SecureRandom } from "effect/crypto"
import { SqlClient } from "effect/sql"
import { Address } from "../Address.ts"
import { shareOwner, shareToken } from "./ShareToken.ts"
import { decodeRows, newId } from "../Database.ts"
import { orDie } from "../library/Changes.ts"
import { Library } from "../library/Library.ts"

const MAX_SHARES = 500
/** Items a folder or tag page and its feed show, newest first. */
const MAX_ITEMS = 100
const DAY = 24 * 60 * 60 * 1000

const ShareRow = Schema.Struct({
  id: Schema.String,
  user_id: Schema.String,
  token: Schema.String,
  kind: Schema.Literals(["item", "folder", "tag"]),
  target: Schema.String,
  expires_at: Schema.NullOr(Schema.Finite),
  created_at: Schema.Finite,
  viewed_at: Schema.NullOr(Schema.Finite)
})
type ShareRow = typeof ShareRow.Type
const decodeShareRows = decodeRows(ShareRow)

/** One link on a shared page. Only what the page shows leaves the library. */
export interface SharedLink {
  readonly title: string
  readonly url: string | null
  readonly siteName: string | null
  readonly savedAt: number
}

/** What a shared link shows to someone who isn't signed in. */
export type SharedView =
  | {
    readonly _tag: "Item"
    readonly title: string
    readonly url: string | null
    readonly siteName: string | null
    readonly note: string
    readonly highlights: ReadonlyArray<Pick<Highlight, "quote" | "note">>
    readonly savedAt: number
  }
  | {
    readonly _tag: "List"
    readonly kind: "folder" | "tag"
    readonly title: string
    readonly items: ReadonlyArray<SharedLink>
    /** When the newest item was saved, for the feed. */
    readonly updatedAt: number
  }

const linkOf = (item: Item): SharedLink => ({
  title: item.title || item.url || "Untitled",
  url: item.url,
  siteName: item.siteName,
  savedAt: item.savedAt
})

/**
 * Read-only links to one item, a folder or a tag, for anyone who has them.
 * Each link is a long random token that can be deleted, and can stop working
 * after some days. An item's link shows its title, address, the person's
 * note and highlights; a folder's or tag's shows its links' titles and
 * addresses, and has a feed. Saved page text, files and private details
 * never leave.
 */
export class Shares extends Context.Service<Shares, {
  /** Links that work, or those for one item, folder or tag. */
  readonly list: (userId: string, filter?: { kind: ShareKind; target: string }) => Effect.Effect<ReadonlyArray<Share>>
  readonly create: (userId: string, input: ShareInput) => Effect.Effect<Share, BadRequest | NotFound>
  readonly remove: (userId: string, id: string) => Effect.Effect<void, NotFound>
  /** What a link shows, for anyone. A link that was deleted, ran out, or points at something gone isn't found. */
  readonly view: (token: string) => Effect.Effect<SharedView, NotFound>
}>()("aruvi/Shares") {
  static readonly layer = Layer.effect(
    Shares,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const library = yield* Library
      const random = yield* SecureRandom.SecureRandom
      const address = yield* Address

      /** What a link is for, in words, or `undefined` when that's gone. */
      const labelOf = Effect.fnUntraced(function*(userId: string, kind: ShareKind, target: string) {
        if (kind === "tag") return target
        if (kind === "folder") {
          const folder = yield* library.findFolder(userId, target).pipe(Effect.orElseSucceed(() => undefined))
          return folder === undefined || folder === null ? undefined : folder.name
        }
        const item = yield* library.getItem(userId, target).pipe(Effect.orElseSucceed(() => undefined))
        return item === undefined || item.state === "trashed" ? undefined : item.title || item.url || "Untitled"
      })

      const toShare = Effect.fnUntraced(function*(row: ShareRow) {
        return {
          id: row.id,
          kind: row.kind,
          target: row.target,
          label: (yield* labelOf(row.user_id, row.kind, row.target)) ?? "",
          url: `${address.publicUrl}/s/${row.token}`,
          expiresAt: row.expires_at,
          createdAt: row.created_at,
          viewedAt: row.viewed_at
        } satisfies Share
      })

      const list = Effect.fn("Shares.list")(function*(userId: string, filter?: { kind: ShareKind; target: string }) {
        const now = yield* Clock.currentTimeMillis
        const rows = yield* sql`
          SELECT * FROM shares
          WHERE user_id = ${userId} AND (expires_at IS NULL OR expires_at > ${now})
            ${filter === undefined ? sql`` : sql`AND kind = ${filter.kind} AND target = ${filter.target}`}
          ORDER BY created_at DESC
        `.pipe(Effect.flatMap(decodeShareRows), Effect.orDie)
        return yield* Effect.forEach(rows, toShare)
      })

      const create = Effect.fn("Shares.create")(function*(userId: string, input: ShareInput) {
        const now = yield* Clock.currentTimeMillis
        const [count] = yield* orDie(sql<{ n: number }>`
          SELECT COUNT(*) AS n FROM shares WHERE user_id = ${userId} AND (expires_at IS NULL OR expires_at > ${now})
        `)
        if ((count?.n ?? 0) >= MAX_SHARES) return yield* new BadRequest({ message: `You can have up to ${MAX_SHARES} shared links.` })
        // A folder is shared by its id and a tag by its name, as the person sees it.
        let target = input.target.trim()
        if (input.kind === "folder") {
          const folder = yield* library.findFolder(userId, target)
          if (folder === undefined || folder === null) return yield* new BadRequest({ message: "Choose a folder to share." })
          target = folder.id
        } else if (input.kind === "tag") {
          target = target.replace(/^#/, "").toLowerCase()
          const tags = yield* library.listTags(userId)
          if (!tags.some((tag) => tag.name === target)) return yield* new NotFound({ message: "That tag isn't on any item." })
        } else {
          const item = yield* library.getItem(userId, target)
          if (item.state === "trashed") return yield* new BadRequest({ message: "Items in the trash can't be shared." })
          target = item.id
        }
        const row: ShareRow = {
          id: newId(),
          user_id: userId,
          // The person's id comes first, so a link says which library to ask.
          token: shareToken(userId, Base64Url.encode(yield* random.randomBytes(18))),
          kind: input.kind,
          target,
          expires_at: input.days === undefined ? null : now + input.days * DAY,
          created_at: now,
          viewed_at: null
        }
        yield* orDie(sql`INSERT INTO shares ${sql.insert(row)}`)
        return yield* toShare(row)
      })

      const remove = Effect.fn("Shares.remove")(function*(userId: string, id: string) {
        const result = yield* orDie(sql<{ id: string }>`DELETE FROM shares WHERE id = ${id} AND user_id = ${userId} RETURNING id`)
        if (result.length === 0) return yield* new NotFound({ message: "That link is already gone." })
      })

      const gone = new NotFound({ message: "This link doesn't work anymore." })

      const view = Effect.fn("Shares.view")(function*(token: string) {
        if (shareOwner(token) === undefined) return yield* gone
        const now = yield* Clock.currentTimeMillis
        const [row] = yield* sql`SELECT * FROM shares WHERE token = ${token}`.pipe(Effect.flatMap(decodeShareRows), Effect.orDie)
        if (row === undefined || (row.expires_at !== null && row.expires_at <= now)) return yield* gone
        // Opening it is noted at most once a minute, so the person sees it's in use.
        if (row.viewed_at === null || now - row.viewed_at > 60_000) {
          yield* orDie(sql`UPDATE shares SET viewed_at = ${now} WHERE id = ${row.id}`)
        }
        const userId = row.user_id
        if (row.kind === "item") {
          const item = yield* library.getItem(userId, row.target).pipe(Effect.mapError(() => gone))
          if (item.state === "trashed") return yield* gone
          return {
            _tag: "Item",
            title: item.title || item.url || "Untitled",
            url: item.url,
            siteName: item.siteName,
            note: item.note,
            highlights: item.highlights.map(({ quote, note }) => ({ quote, note })),
            savedAt: item.savedAt
          } satisfies SharedView
        }
        const title = yield* labelOf(userId, row.kind, row.target)
        if (title === undefined) return yield* gone
        const page = yield* library.search(userId, row.kind === "folder"
          ? { query: "", folderId: row.target, sort: "newest", limit: MAX_ITEMS }
          : { query: `tag:"${row.target.replace(/"/g, "")}"`, sort: "newest", limit: MAX_ITEMS }).pipe(Effect.mapError(() => gone))
        const items = page.items.map(linkOf)
        return {
          _tag: "List",
          kind: row.kind,
          title,
          items,
          updatedAt: page.items.reduce((latest, item) => Math.max(latest, item.savedAt), row.created_at)
        } satisfies SharedView
      })

      return Shares.of({ list, create, remove, view })
    })
  )
}
