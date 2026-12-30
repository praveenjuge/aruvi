import type { Feed, FeedCheck, FeedInput, FeedPatch } from "@aruvi/api/domain/Feed"
import { BadRequest, Conflict, NotFound } from "@aruvi/api/Errors"
import { normalizeUrl } from "@aruvi/api/urls"
import { Clock, Context, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { decodeRows, inList, newId } from "../Database.ts"
import { decodeHtml } from "../extract/Extract.ts"
import { SafeFetch } from "../extract/SafeFetch.ts"
import { Jobs } from "../jobs/Jobs.ts"
import { type Caller, orDie, plural, quote } from "../library/Changes.ts"
import { Library } from "../library/Library.ts"
import { discoverFeed, type FeedEntry, parseFeed, type ParsedFeed } from "./Parse.ts"
import { pullInFor } from "./PullIns.ts"

const MAX_FEEDS = 200
/** Entries saved from a feed when it's added; older ones are only marked as seen. */
const FIRST_SAVE = 3
/** Entries saved in one check, newest first. A feed that posts more in an hour skips the rest. */
const MAX_SAVE = 50
/** Stars or favourites saved in one go: as many as one page of them holds. */
const PULL_IN_SAVE = 100
/** How long a feed waits between checks. */
export const CHECK_EVERY = 60 * 60 * 1000
const accept = "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, text/html;q=0.5, */*;q=0.1"

const FeedRow = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  title: Schema.String,
  folder_id: Schema.NullOr(Schema.String),
  read_later: Schema.Finite,
  checked_at: Schema.NullOr(Schema.Finite),
  last_error: Schema.NullOr(Schema.String),
  created_at: Schema.Finite,
  saved: Schema.Finite
})
const decodeFeedRows = decodeRows(FeedRow)

const toFeed = (row: typeof FeedRow.Type): Feed => ({
  id: row.id,
  url: row.url,
  title: row.title,
  folderId: row.folder_id,
  readLater: row.read_later === 1,
  saved: row.saved,
  checkedAt: row.checked_at,
  lastError: row.last_error,
  createdAt: row.created_at
})

/** Aruvi saving for the person, as the feed, so the activity log says where a link came from. */
const asFeed = (userId: string, title: string): Caller => ({
  userId,
  actor: { _tag: "System", name: `Feed ${quote(title)}`, source: "feeds" }
})

/**
 * Feeds a person follows. Every hour Aruvi checks each one and saves its new
 * entries as links, filed where the person chose, as one change in the
 * activity log that can be undone. Each entry is saved once, so one that's
 * deleted or undone doesn't come back.
 */
export class Feeds extends Context.Service<Feeds, {
  readonly list: (userId: string) => Effect.Effect<ReadonlyArray<Feed>>
  /** Follows a feed, or the feed a site links to, and saves its latest few entries. */
  readonly add: (userId: string, input: FeedInput) => Effect.Effect<FeedCheck, BadRequest | NotFound | Conflict>
  readonly update: (userId: string, id: string, patch: FeedPatch) => Effect.Effect<Feed, BadRequest | NotFound>
  /** Stops following a feed. Links saved from it stay. */
  readonly remove: (userId: string, id: string) => Effect.Effect<void, NotFound>
  /** Checks a feed now. A failed check is kept on the feed, not returned as an error. */
  readonly check: (userId: string, id: string) => Effect.Effect<FeedCheck, NotFound>
  /** Checks every feed that's due, one at a time. Run by the worker; safe to run twice. */
  readonly checkDue: Effect.Effect<number>
  /** When the next feed is due, if there's one. */
  readonly nextDue: Effect.Effect<number | null>
}>()("aruvi/Feeds") {
  static readonly layer = Layer.effect(
    Feeds,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient
      const library = yield* Library
      const fetcher = yield* SafeFetch
      const jobs = yield* Jobs
      /** Feeds being checked now, so a check by hand and the hourly one don't save the same entries twice. */
      const busy = new Set<string>()

      const select = (userId: string, id?: string) =>
        sql`
          SELECT f.id, f.url, f.title, f.folder_id, f.read_later, f.checked_at, f.last_error, f.created_at,
            (SELECT COUNT(*) FROM feed_entries e WHERE e.feed_id = f.id AND e.saved = 1) AS saved
          FROM feeds f
          WHERE f.user_id = ${userId} ${id === undefined ? sql`` : sql`AND f.id = ${id}`}
          ORDER BY f.title COLLATE NOCASE, f.created_at
        `.pipe(Effect.flatMap(decodeFeedRows), Effect.map((rows) => rows.map(toFeed)), Effect.orDie)

      const one = Effect.fnUntraced(function*(userId: string, id: string) {
        const [feed] = yield* select(userId, id)
        if (feed === undefined) return yield* new NotFound({ message: "You don't follow that feed." })
        return feed
      })

      const fetchText = (url: string) =>
        fetcher.get(url, { maxBytes: 5 * 1024 * 1024, accept }).pipe(
          Effect.map((page) => ({ url: page.url, text: decodeHtml(page.body, page.contentType) })),
          Effect.mapError((error) => new BadRequest({ message: error.message }))
        )

      /** Reads a feed. With `discover`, a web page is searched for the feed it links to. */
      const read = Effect.fnUntraced(function*(url: string, discover: boolean) {
        const pullIn = pullInFor(url)
        if (pullIn !== undefined) {
          const list = yield* fetcher.get(pullIn.fetchUrl, { maxBytes: 5 * 1024 * 1024, accept: pullIn.accept }).pipe(
            Effect.mapError((error) => new BadRequest({ message: error.gone === true ? "Aruvi couldn't find that account." : error.message }))
          )
          const parsed = pullIn.parse(decodeHtml(list.body, list.contentType))
          if (parsed === undefined) return yield* new BadRequest({ message: "Aruvi couldn't read that list." })
          return { url: pullIn.url, feed: parsed }
        }
        const page = yield* fetchText(url)
        const feed = parseFeed(page.text, page.url)
        if (feed !== undefined) return { url: page.url, feed }
        const found = discover ? discoverFeed(page.text, page.url) : undefined
        if (found === undefined) {
          return yield* new BadRequest({ message: discover ? "Aruvi couldn't find a feed there." : "That address isn't a feed anymore." })
        }
        const linked = yield* fetchText(found)
        const parsed = parseFeed(linked.text, linked.url)
        if (parsed === undefined) return yield* new BadRequest({ message: "Aruvi couldn't read that site's feed." })
        return { url: linked.url, feed: parsed }
      })

      /**
       * Saves the entries not seen before as one change, and marks every entry
       * as seen. Links already in the library are left alone. Safe to run twice:
       * an entry's link is saved only when it isn't in the library yet.
       */
      const saveNew = Effect.fnUntraced(function*(userId: string, feed: Feed, parsed: ParsedFeed, limit: number) {
        const seen = new Set<string>()
        for (let n = 0; n < parsed.entries.length; n += 400) {
          const keys = parsed.entries.slice(n, n + 400).map((entry) => entry.key)
          const rows = yield* orDie(sql<{ entry_key: string }>`
            SELECT entry_key FROM feed_entries WHERE feed_id = ${feed.id} AND ${inList(sql, "entry_key", keys)}
          `)
          for (const row of rows) seen.add(row.entry_key)
        }
        const fresh = parsed.entries.filter((entry) => !seen.has(entry.key))
        const wanted = fresh.slice(0, limit)
        const now = yield* Clock.currentTimeMillis
        const saved = wanted.length === 0 ? [] : yield* library.runChange(asFeed(userId, feed.title), "save", (recorder) =>
          Effect.gen(function*() {
            const made: Array<{ id: string; entry: FeedEntry }> = []
            const keys = new Set<string>()
            // Oldest first, so the newest entry ends up at the top of the library.
            for (const entry of wanted.toReversed()) {
              const normalized = normalizeUrl(entry.url)
              if (normalized === undefined || keys.has(normalized.key)) continue
              keys.add(normalized.key)
              const [existing] = yield* sql<{ id: string }>`SELECT id FROM items WHERE user_id = ${userId} AND url_key = ${normalized.key}`
              if (existing !== undefined) continue
              const id = newId()
              yield* recorder.insertItem({
                id,
                type: "link",
                url: normalized.url,
                urlKey: normalized.key,
                title: entry.title,
                note: "",
                folderId: feed.folderId,
                source: "rest"
              })
              if (feed.readLater) yield* recorder.updateItem(id, { read_later_at: now })
              made.push({ id, entry })
            }
            const first = made[0]
            made.reverse()
            return {
              result: made,
              summary: made.length === 1 && first !== undefined
                ? `Saved ${quote(first.entry.title || first.entry.url)} from ${quote(feed.title)}`
                : `Saved ${plural(made.length, "link")} from ${quote(feed.title)}`
            }
          })).pipe(Effect.map(({ result }) => result))
        const savedKeys = new Set(saved.map(({ entry }) => entry.key))
        // Entries saved count toward the feed; the rest are only remembered.
        for (let n = 0; n < fresh.length; n += 200) {
          const entries = fresh.slice(n, n + 200).map((entry) => ({ key: entry.key, saved: savedKeys.has(entry.key) ? 1 : 0 }))
          yield* orDie(sql`
            INSERT OR IGNORE INTO feed_entries (feed_id, entry_key, user_id, saved, created_at)
            SELECT ${feed.id}, value ->> 'key', ${userId}, value ->> 'saved', ${now} FROM json_each(${JSON.stringify(entries)})
          `)
        }
        for (const { id } of saved) yield* jobs.fetchLink({ userId, itemId: id })
        return saved.length
      })

      const record = (id: string, error: string | null) =>
        Clock.currentTimeMillis.pipe(
          Effect.flatMap((now) => sql`UPDATE feeds SET checked_at = ${now}, last_error = ${error} WHERE id = ${id}`),
          orDie
        )

      const checkFeed = Effect.fnUntraced(function*(userId: string, feed: Feed) {
        if (busy.has(feed.id)) return 0
        busy.add(feed.id)
        return yield* Effect.gen(function*() {
          const outcome = yield* read(feed.url, false).pipe(Effect.result)
          if (outcome._tag === "Failure") {
            yield* record(feed.id, outcome.failure.message)
            return 0
          }
          const saved = yield* saveNew(userId, feed, outcome.success.feed, pullInFor(feed.url) === undefined ? MAX_SAVE : PULL_IN_SAVE)
          yield* record(feed.id, null)
          return saved
        }).pipe(Effect.ensuring(Effect.sync(() => busy.delete(feed.id))))
      })

      const list = (userId: string) => select(userId)

      const add = Effect.fn("Feeds.add")(function*(userId: string, input: FeedInput) {
        const [count] = yield* orDie(sql<{ n: number }>`SELECT COUNT(*) AS n FROM feeds WHERE user_id = ${userId}`)
        if ((count?.n ?? 0) >= MAX_FEEDS) return yield* new BadRequest({ message: `You can follow up to ${MAX_FEEDS} feeds.` })
        const address = normalizeUrl(input.url.trim())
        if (address === undefined) return yield* new BadRequest({ message: "That doesn't look like a web address." })
        const folderId = (yield* library.resolveFolder(userId, input.folder)) ?? null
        const { url, feed: parsed } = yield* read(address.url, true)
        const [existing] = yield* orDie(sql<{ id: string }>`SELECT id FROM feeds WHERE user_id = ${userId} AND url = ${url}`)
        if (existing !== undefined) return yield* new Conflict({ message: "You already follow that feed." })
        const id = newId()
        const now = yield* Clock.currentTimeMillis
        const title = parsed.title || new URL(url).hostname
        yield* orDie(sql`INSERT INTO feeds ${
          sql.insert({ id, user_id: userId, url, title, folder_id: folderId, read_later: input.readLater === true ? 1 : 0, created_at: now, checked_at: now })
        }`)
        const feed = yield* one(userId, id)
        busy.add(id)
        // A feed starts with its latest few posts; stars and favourites come in whole, as far as one page goes.
        const first = pullInFor(url) === undefined ? FIRST_SAVE : PULL_IN_SAVE
        const saved = yield* saveNew(userId, feed, parsed, first).pipe(Effect.ensuring(Effect.sync(() => busy.delete(id))))
        return { feed: yield* one(userId, id), saved }
      })

      const update = Effect.fn("Feeds.update")(function*(userId: string, id: string, patch: FeedPatch) {
        yield* one(userId, id)
        const fields: Record<string, string | number | null> = {}
        if (patch.title !== undefined) fields.title = patch.title.trim()
        if (patch.folder !== undefined) fields.folder_id = (yield* library.resolveFolder(userId, patch.folder)) ?? null
        if (patch.readLater !== undefined) fields.read_later = patch.readLater ? 1 : 0
        if (Object.keys(fields).length > 0) {
          yield* orDie(sql`UPDATE feeds SET ${sql.update(fields)} WHERE id = ${id} AND user_id = ${userId}`)
        }
        return yield* one(userId, id)
      })

      const remove = Effect.fn("Feeds.remove")(function*(userId: string, id: string) {
        yield* one(userId, id)
        yield* orDie(sql`DELETE FROM feeds WHERE id = ${id} AND user_id = ${userId}`)
      })

      const check = Effect.fn("Feeds.check")(function*(userId: string, id: string) {
        const saved = yield* checkFeed(userId, yield* one(userId, id))
        return { feed: yield* one(userId, id), saved }
      })

      const checkDue = Effect.gen(function*() {
        const now = yield* Clock.currentTimeMillis
        const due = yield* orDie(sql<{ id: string; user_id: string }>`
          SELECT id, user_id FROM feeds WHERE checked_at IS NULL OR checked_at <= ${now - CHECK_EVERY}
          ORDER BY checked_at LIMIT 20
        `)
        let saved = 0
        for (const row of due) {
          const [feed] = yield* select(row.user_id, row.id)
          if (feed === undefined) continue
          saved += yield* checkFeed(row.user_id, feed).pipe(
            Effect.catchCause((cause) => Effect.logWarning("A feed check failed", cause).pipe(Effect.as(0)))
          )
        }
        return saved
      })

      const nextDue = orDie(sql<{ due: number | null }>`SELECT MIN(COALESCE(checked_at, 0)) + ${CHECK_EVERY} AS due FROM feeds`).pipe(
        Effect.map(([row]) => row?.due ?? null)
      )

      return Feeds.of({ list, add, update, remove, check, checkDue, nextDue })
    })
  )
}
