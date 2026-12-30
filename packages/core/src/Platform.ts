import type { DurableObjectStorage, SqlStorage } from "@cloudflare/workers-types"
import { SqliteClient } from "@effect/sql-sqlite-do"
import { Context, Effect, FileSystem, Layer, Path } from "effect"
import { Digest, Mac, SecureRandom } from "effect/crypto"
import { Etag, HttpPlatform } from "effect/http"
import type { SqlClient } from "effect/sql"
import { WriteQuota } from "./WriteQuota.ts"

/**
 * The one module that names Cloudflare: the accounts and each library run in a
 * Durable Object of their own, which holds their database. Everything else
 * talks to Effect services.
 */

/** The storage of the Durable Object this runs in, which the Worker provides. */
export class DurableStorage extends Context.Service<DurableStorage, DurableObjectStorage>()("aruvi/DurableStorage") {}

/** The parts of an R2 bucket that Aruvi uses. */
interface Bucket {
  readonly put: (key: string, bytes: Uint8Array | ReadableStream<Uint8Array>, options?: { httpMetadata: { contentType: string } }) => Promise<unknown>
  readonly get: (key: string, options?: { range: { offset: number; length?: number } }) => Promise<{ readonly body: ReadableStream<Uint8Array> } | null>
  readonly createMultipartUpload: (key: string, options?: { httpMetadata: { contentType: string } }) => Promise<{
    readonly uploadPart: (number: number, bytes: Uint8Array) => Promise<{ readonly partNumber: number; readonly etag: string }>
    readonly complete: (parts: Array<{ readonly partNumber: number; readonly etag: string }>) => Promise<unknown>
    readonly abort: () => Promise<void>
  }>
  readonly delete: (keys: string | Array<string>) => Promise<void>
  readonly list: (options: { prefix?: string; cursor?: string }) => Promise<
    { readonly objects: ReadonlyArray<{ readonly key: string; readonly uploaded: Date }> } & ({ readonly truncated: false } | { readonly truncated: true; readonly cursor: string })
  >
}

/** The R2 bucket that holds images, PDFs and page snapshots, which the Worker provides. */
export class FilesBucket extends Context.Service<FilesBucket, Bucket>()("aruvi/FilesBucket") {}

const DAY = 86_400_000
/** The count is kept in storage each time it grows by this much, since a sleeping library forgets the rest. */
const SAVE_EVERY = 500
const ROWS_WRITTEN = "rows-written"
/** When the first change since the last backup was made. */
const CHANGED_AT = "changed-at"
/** Signs sessions and locks two-step secrets. */
export const INSTALL_SECRET = "install-secret"

/**
 * Counts the rows written through a Durable Object's storage, as Cloudflare
 * bills them, indexes included. `left` says how many more background work may
 * write today after this many.
 */
export const meterWrites = async (storage: DurableObjectStorage, left: (written: number, day: number) => number) => {
  const today = () => Math.floor(Date.now() / DAY)
  let { day, rows } = await storage.get<{ day: number; rows: number }>(ROWS_WRITTEN) ?? { day: today(), rows: 0 }
  let saved = rows
  let changedAt = await storage.get<number>(CHANGED_AT) ?? null
  /** The latest query. It knows what it wrote only once its rows have been read. */
  let latest: { readonly rowsWritten: number } | undefined
  const count = () => {
    const written = latest?.rowsWritten ?? 0
    latest = undefined
    rows += written
    if (written > 0 && changedAt === null) {
      changedAt = Date.now()
      void storage.put(CHANGED_AT, changedAt)
    }
    if (day !== today()) {
      day = today()
      rows = saved = 0
    }
    return rows
  }
  const save = async () => {
    if (count() === saved) return
    saved = ++rows
    await storage.put(ROWS_WRITTEN, { day, rows })
  }
  const exec: SqlStorage["exec"] = (query, ...values) => {
    if (count() - saved >= SAVE_EVERY) void save()
    const cursor = storage.sql.exec(query, ...values)
    latest = cursor
    return cursor as never
  }
  /** The same object with some parts replaced. Cloudflare's own methods only work on the original. */
  const withParts = <T extends object>(original: T, parts: Partial<T>) =>
    new Proxy(original, {
      get: (target, name) => {
        if (name in parts) return parts[name as keyof T]
        const value = Reflect.get(target, name, target)
        return typeof value === "function" ? value.bind(target) : value
      }
    })
  const quota = WriteQuota.of({
    left: () => Math.max(0, left(count(), today())),
    resetsAt: () => (today() + 1) * DAY
  })
  return {
    storage: withParts(storage, { sql: withParts(storage.sql, { exec }) }),
    quota,
    save,
    rowsWritten: count,
    /** The day the count is for, in days since the epoch. */
    today,
    /** When the first change since the last backup was made, or nothing. */
    changedAt: () => (count(), changedAt),
    /** Runs a backup, and starts watching for changes again from when it began. */
    whileBackingUp: async <A>(backUp: () => Promise<A>) => {
      const before = changedAt
      changedAt = null
      try {
        const result = await backUp()
        if (changedAt === null) await storage.delete(CHANGED_AT)
        return result
      } catch (error) {
        changedAt = before
        throw error
      }
    }
  }
}

/** Requests to other sites that one turn may make. The free plan stops a turn at 50, redirects included, and the paid one at 10,000. */
const REQUESTS_PER_TURN = 45
const REQUESTS_PER_PAID_TURN = 1000

/**
 * The requests Aruvi may still make to other sites. Cloudflare counts them
 * per turn (a request to Aruvi, or an alarm), so each turn starts with a full
 * allowance. When it runs out, `onEmpty` asks for another turn, and requests
 * wait for that instead of failing. Some accounts get fewer than the plan
 * says, so Cloudflare refusing one also counts as running out.
 */
export const makeAllowance = (onEmpty: () => void, isPaid: () => boolean) => {
  const full = () => isPaid() ? REQUESTS_PER_PAID_TURN : REQUESTS_PER_TURN
  let left = full()
  let turn = 0
  let waiting: Array<() => void> = []
  const take = async () => {
    while (left <= 0) {
      const refilled = new Promise<void>((resolve) => waiting.push(resolve))
      onEmpty()
      await refilled
    }
    left--
  }
  return {
    refill: () => {
      left = full()
      turn++
      const woken = waiting
      waiting = []
      for (const wake of woken) wake()
    },
    isSpent: () => left <= 0,
    /** `fetch`, once there's room for it. */
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      while (true) {
        await take()
        const askedIn = turn
        try {
          return await globalThis.fetch(input as RequestInfo, init)
        } catch (error) {
          // Refused before anything was sent, so asking again is safe.
          if (!String(error).includes("Too many subrequests")) throw error
          if (askedIn === turn) left = 0
        }
      }
    }) as typeof globalThis.fetch
  }
}

/** R2 takes a large file in parts of at least 5 MB, all but the last of one size. */
const PART = 5 * 1024 * 1024

/**
 * Writes a file of unknown size to the bucket as it comes in, holding one
 * part at a time. Nothing is there until `finish`, or ever after `abort`.
 */
export const makePartWriter = (files: Bucket, key: string, contentType: string) => {
  const options = { httpMetadata: { contentType } }
  let buffer = new Uint8Array(64 * 1024)
  let size = 0
  let upload: Awaited<ReturnType<Bucket["createMultipartUpload"]>> | undefined
  const parts: Array<{ readonly partNumber: number; readonly etag: string }> = []
  const send = async () => {
    upload ??= await files.createMultipartUpload(key, options)
    parts.push(await upload.uploadPart(parts.length + 1, buffer.slice(0, size)))
    size = 0
  }
  return {
    write: async (chunk: Uint8Array) => {
      let rest = chunk
      while (rest.byteLength > 0) {
        if (size + rest.byteLength > buffer.byteLength && buffer.byteLength < PART) {
          const larger = new Uint8Array(Math.min(PART, Math.max(buffer.byteLength * 2, size + rest.byteLength)))
          larger.set(buffer.subarray(0, size))
          buffer = larger
        }
        const taken = rest.subarray(0, buffer.byteLength - size)
        buffer.set(taken, size)
        size += taken.byteLength
        rest = rest.subarray(taken.byteLength)
        if (size === PART) await send()
      }
    },
    finish: async () => {
      // One smaller than a part goes in one piece.
      if (upload === undefined) {
        await files.put(key, buffer.subarray(0, size), options)
        return
      }
      if (size > 0) await send()
      await upload.complete(parts)
    },
    abort: async () => {
      await upload?.abort()
    }
  }
}

/** The Web Crypto that Aruvi's services run on. */
export const PlatformLive = Layer.mergeAll(
  Digest.layerWebCrypto,
  Mac.layerWebCrypto
).pipe(Layer.provideMerge(SecureRandom.layerWebCrypto))

/** The Durable Object's own SQLite database. */
export const SqliteLive: Layer.Layer<SqlClient.SqlClient, never, DurableStorage> = Layer.unwrap(Effect.map(DurableStorage, (storage) => SqliteClient.layer({ storage })))

/**
 * The install's one secret, or the one `create` makes on the first run. It's in
 * the Durable Object's key-value storage, apart from the library's tables, so an
 * export of the library doesn't carry it.
 */
export const installSecret = Effect.fnUntraced(function*(create: Effect.Effect<string>) {
  const storage = yield* DurableStorage
  const stored = yield* Effect.promise(() => storage.get<string>(INSTALL_SECRET))
  if (stored !== undefined) return stored
  const created = yield* create
  yield* Effect.promise(() => storage.put(INSTALL_SECRET, created))
  return created
})

/** What a router asks for. Aruvi has no disk, and streams files from the bucket itself. */
export const HttpServicesLive = Layer.mergeAll(HttpPlatform.layer, Etag.layerWeak).pipe(
  Layer.provideMerge(Layer.mergeAll(FileSystem.layerNoop({}), Path.layer))
)
