import { Context, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import type { StorageUsage } from "@aruvi/api/domain/Storage"
import { decodeRows } from "../Database.ts"
import { Files } from "../files/Files.ts"

const decodeUsage = decodeRows(Schema.Struct({ count: Schema.Finite, bytes: Schema.Finite }))

/** Reads how much room a person's library takes, for the Storage section in settings. */
export class Storage extends Context.Service<Storage, {
  readonly usage: (userId: string) => Effect.Effect<StorageUsage>
}>()("aruvi/Storage") {
  static readonly layer = Layer.effect(
    Storage,
    Effect.gen(function*() {
      const sql = yield* SqlClient.SqlClient

      const { room } = yield* Files
      const one = (rows: ReadonlyArray<unknown>) =>
        decodeUsage(rows).pipe(Effect.map(([row]) => row ?? { count: 0, bytes: 0 }))

      const usage = Effect.fn("Storage.usage")(function*(userId: string) {
        const files = (kind: "original" | "snapshot") =>
          sql`
            SELECT COUNT(*) AS count, COALESCE(SUM(COALESCE(f.stored_size, f.size)), 0) AS bytes
            FROM files f JOIN items i ON i.id = COALESCE(f.item_id, f.cover_of) AND i.user_id = f.user_id
            WHERE f.user_id = ${userId} AND f.kind = ${kind}
          `.pipe(Effect.flatMap(one))
        const [items, originals, snapshots, text, searchIndex, trash] = yield* Effect.all([
          sql`
            SELECT COUNT(*) AS count, COALESCE(SUM(
              LENGTH(CAST(title AS BLOB)) + LENGTH(CAST(note AS BLOB))
              + COALESCE(LENGTH(CAST(summary AS BLOB)), 0) + COALESCE(LENGTH(CAST(url AS BLOB)), 0)
            ), 0) AS bytes
            FROM items WHERE user_id = ${userId}
          `.pipe(Effect.flatMap(one)),
          // Files whose items are gone wait for cleanup, so they aren't counted.
          files("original"),
          files("snapshot"),
          sql`
            SELECT COUNT(*) AS count, COALESCE(SUM(LENGTH(CAST(markdown AS BLOB))), 0) AS bytes
            FROM item_content WHERE user_id = ${userId} AND markdown IS NOT NULL
          `.pipe(Effect.flatMap(one)),
          sql`
            SELECT COUNT(*) AS count, COALESCE(SUM(LENGTH(embedding)), 0) AS bytes
            FROM chunks WHERE user_id = ${userId}
          `.pipe(Effect.flatMap(one)),
          sql`
            SELECT COUNT(*) AS count,
              COALESCE(SUM(
                LENGTH(CAST(i.title AS BLOB)) + LENGTH(CAST(i.note AS BLOB))
                + COALESCE(LENGTH(CAST(i.summary AS BLOB)), 0) + COALESCE(LENGTH(CAST(i.url AS BLOB)), 0)
                + COALESCE(f.size, 0) + COALESCE(LENGTH(CAST(c.markdown AS BLOB)), 0) + COALESCE(e.bytes, 0)
              ), 0) AS bytes
            FROM items i
            LEFT JOIN (
              SELECT COALESCE(item_id, cover_of) AS item_id, SUM(COALESCE(stored_size, size)) AS size FROM files
              WHERE user_id = ${userId} AND COALESCE(item_id, cover_of) IS NOT NULL GROUP BY 1
            ) f ON f.item_id = i.id
            LEFT JOIN item_content c ON c.item_id = i.id AND c.user_id = i.user_id
            LEFT JOIN (
              SELECT item_id, SUM(LENGTH(embedding)) AS bytes FROM chunks WHERE user_id = ${userId} GROUP BY item_id
            ) e ON e.item_id = i.id
            WHERE i.user_id = ${userId} AND i.state = 'trashed'
          `.pipe(Effect.flatMap(one))
        ], { concurrency: "unbounded" })
        return {
          items,
          files: originals,
          snapshots,
          text,
          searchIndex: searchIndex.bytes,
          trash,
          total: items.bytes + originals.bytes + snapshots.bytes + text.bytes + searchIndex.bytes,
          room: yield* room
        }
      }, Effect.orDie)

      return Storage.of({ usage })
    })
  )
}
