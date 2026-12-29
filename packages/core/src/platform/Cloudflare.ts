import type { DurableObjectStorage, FixedLengthStream as FixedLength, SqlStorage } from "@cloudflare/workers-types"
import { SqliteClient } from "@effect/sql-sqlite-do"
import { Context, Effect, FileSystem, Layer, Path, PlatformError, Sink, Stream } from "effect"
import { Aead, Digest, Kdf, Mac, SecureRandom } from "effect/crypto"
import { Etag, HttpPlatform } from "effect/http"
import { Dns, NetAddress } from "effect/net"
import type { SqlClient } from "effect/sql"
import { S3, S3Error } from "../files/S3.ts"
import { SecretStore } from "../SecretStore.ts"
import type { WriteQuota } from "../WriteQuota.ts"

/** Aruvi on Cloudflare: one Durable Object, which holds the database. */

/** The storage of the Durable Object that Aruvi runs in, which the Worker provides. */
export const DurableStorage = Context.Reference<DurableObjectStorage>("aruvi/DurableStorage", {
  defaultValue: () => {
    throw new Error("Aruvi's Durable Object didn't provide its storage.")
  }
})

/** The parts of an R2 bucket that Aruvi uses. */
interface Bucket {
  readonly put: (key: string, bytes: Uint8Array | ReadableStream<Uint8Array>, options?: { httpMetadata: { contentType: string } }) => Promise<unknown>
  readonly get: (key: string, options?: { range: { offset: number; length?: number } }) => Promise<{ readonly body: ReadableStream<Uint8Array> } | null>
  readonly createMultipartUpload: (key: string) => Promise<{
    readonly uploadPart: (number: number, bytes: Uint8Array) => Promise<{ readonly partNumber: number; readonly etag: string }>
    readonly complete: (parts: Array<{ readonly partNumber: number; readonly etag: string }>) => Promise<unknown>
    readonly abort: () => Promise<void>
  }>
  readonly delete: (key: string) => Promise<void>
}

/** The R2 bucket that holds images, PDFs and page snapshots, which the Worker provides. */
export const FilesBucket = Context.Reference<Bucket>("aruvi/FilesBucket", {
  defaultValue: () => {
    throw new Error("Aruvi's Worker didn't provide its R2 bucket.")
  }
})

const DAY = 86_400_000
/** What Cloudflare's free plan lets a library write in a day (UTC). */
const ROWS_PER_DAY = 100_000
/** Kept for what people do themselves, once background work has stopped. */
const ROWS_FOR_PEOPLE = 20_000
/** The count is kept in storage each time it grows by this much, since a sleeping library forgets the rest. */
const SAVE_EVERY = 500
const ROWS_WRITTEN = "rows-written"
const PAID_PLAN = "paid-plan"
/** Signs sessions and locks two-step secrets and webhook keys. */
export const INSTALL_SECRET = "install-secret"

/** Counts the rows written through a Durable Object's storage, as Cloudflare bills them, indexes included. */
export const meterWrites = async (storage: DurableObjectStorage) => {
  const today = () => Math.floor(Date.now() / DAY)
  let { day, rows } = await storage.get<{ day: number; rows: number }>(ROWS_WRITTEN) ?? { day: today(), rows: 0 }
  let saved = rows
  let paid = await storage.get<boolean>(PAID_PLAN) ?? false
  /** The latest query. It knows what it wrote only once its rows have been read. */
  let latest: { readonly rowsWritten: number } | undefined
  const count = () => {
    rows += latest?.rowsWritten ?? 0
    latest = undefined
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
  const quota: WriteQuota = {
    left: () => paid ? Number.POSITIVE_INFINITY : Math.max(0, ROWS_PER_DAY - ROWS_FOR_PEOPLE - count()),
    resetsAt: () => (today() + 1) * DAY
  }
  return {
    storage: withParts(storage, { sql: withParts(storage.sql, { exec }) }),
    quota,
    save,
    rowsWritten: count,
    isPaid: () => paid,
    /** The paid plan has no daily limit on writing. */
    setPaid: async (value: boolean) => {
      paid = value
      await storage.put(PAID_PLAN, value)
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
export const makeAllowance = (onEmpty: () => void, isPaid: () => boolean = () => false) => {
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
export type Allowance = ReturnType<typeof makeAllowance>

/** R2 takes a large file in parts of at least 5 MB, all but the last of one size. */
const PART = 5 * 1024 * 1024

/**
 * Writes a file of unknown size to the bucket as it comes in, holding one
 * part at a time. One smaller than a part isn't written: `finish` hands it back.
 */
export const makePartWriter = (files: Bucket, key: string) => {
  let buffer = new Uint8Array(64 * 1024)
  let size = 0
  let total = 0
  let upload: Awaited<ReturnType<Bucket["createMultipartUpload"]>> | undefined
  const parts: Array<{ readonly partNumber: number; readonly etag: string }> = []
  const send = async () => {
    upload ??= await files.createMultipartUpload(key)
    parts.push(await upload.uploadPart(parts.length + 1, buffer.slice(0, size)))
    size = 0
  }
  return {
    write: async (chunk: Uint8Array) => {
      total += chunk.byteLength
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
    /** The file's size, and its bytes when it was too small to be written. */
    finish: async (): Promise<{ readonly size: number; readonly bytes?: Uint8Array }> => {
      if (upload === undefined) return { size: total, bytes: buffer.subarray(0, size) }
      if (size > 0) await send()
      await upload.complete(parts)
      return { size: total }
    },
    abort: async () => {
      await upload?.abort()
    }
  }
}

/** The one bucket, whatever name is asked for. */
const R2Live = Layer.effect(S3, Effect.map(FilesBucket, (bucket) => {
  const fail = (cause: unknown) => new S3Error({ cause })
  const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: fail })
  return S3.of({
    bucket: () => ({
      put: (key, bytes, mimeType) => attempt(() => bucket.put(key, bytes, { httpMetadata: { contentType: mimeType } })).pipe(Effect.asVoid),
      putStream: Effect.fnUntraced(function*(key, bytes, size, mimeType) {
        // R2 wants to know the size before it starts.
        const { readable, writable } = new (globalThis as unknown as { FixedLengthStream: typeof FixedLength }).FixedLengthStream(size) as unknown as TransformStream<Uint8Array, Uint8Array>
        const context = yield* Effect.context<never>()
        yield* attempt(() => Promise.all([
          Stream.toReadableStreamWith(bytes, context).pipeTo(writable),
          bucket.put(key, readable, { httpMetadata: { contentType: mimeType } })
        ])).pipe(Effect.asVoid)
      }),
      stream: (key) =>
        Effect.flatMap(attempt(() => bucket.get(key)), (object) =>
          object === null
            ? Effect.fail(fail(`${key} isn't in the bucket.`))
            : Effect.succeed(Stream.fromReadableStream({ evaluate: () => object.body, onError: fail }))),
      remove: (key) => attempt(() => bucket.delete(key))
    })
  })
}))

/** Where uploads wait to be saved. Any left behind go with the daily backup. */
export const UPLOADS = "aruvi/uploads/"

/**
 * Holds an upload between arriving and being saved, since there's no disk: a
 * small one in memory, and a large one in the bucket, so that several at once
 * still fit in memory.
 */
const uploads = new Map<string, { readonly size: number; readonly bytes?: Uint8Array }>()
const UploadsLive = Layer.effect(FileSystem.FileSystem, Effect.map(FilesBucket, (bucket) => {
  const find = (method: string, path: string) =>
    Effect.suspend(() => {
      const upload = uploads.get(path)
      return upload === undefined
        ? Effect.fail(PlatformError.systemError({ _tag: "NotFound", module: "FileSystem", method, pathOrDescriptor: path }))
        : Effect.succeed(upload)
    })
  const failed = (method: string, path: string) => (cause: unknown) =>
    PlatformError.systemError({ _tag: "Unknown", module: "FileSystem", method, pathOrDescriptor: path, cause })
  const stream: FileSystem.FileSystem["stream"] = (path, options) =>
    Stream.unwrap(Effect.gen(function*() {
      const { size, bytes } = yield* find("stream", path)
      const offset = options?.offset === undefined ? 0 : Number(options.offset)
      const length = Math.min(options?.bytesToRead === undefined ? size : Number(options.bytesToRead), size - offset)
      if (bytes !== undefined) return Stream.succeed(bytes.subarray(offset, offset + length))
      const object = yield* Effect.tryPromise({ try: () => bucket.get(path, { range: { offset, length } }), catch: failed("stream", path) })
      return Stream.fromReadableStream({ evaluate: () => object!.body, onError: failed("stream", path) })
    }))
  const readFile = (path: string) => Stream.mkUint8Array(stream(path))
  return {
    ...FileSystem.makeNoop({
      makeTempDirectoryScoped: () =>
        Effect.acquireRelease(
          Effect.sync(() => `${UPLOADS}${crypto.randomUUID()}`),
          (dir) => Effect.promise(async () => {
            for (const [path, { bytes }] of uploads) {
              if (!path.startsWith(`${dir}/`)) continue
              uploads.delete(path)
              if (bytes === undefined) await bucket.delete(path).catch(() => undefined)
            }
          })
        ),
      stat: (path) => Effect.map(find("stat", path), ({ size }) => ({ type: "File", size: BigInt(size) }) as FileSystem.File.Info),
      stream,
      readFile,
      readFileString: (path) => Effect.map(readFile(path), (bytes) => new TextDecoder().decode(bytes))
    }),
    sink: (path) =>
      Sink.unwrap(Effect.gen(function*() {
        const writer = makePartWriter(bucket, path)
        yield* Effect.addFinalizer((exit) => exit._tag === "Failure" ? Effect.promise(() => writer.abort().catch(() => undefined)) : Effect.void)
        return Sink.forEach((chunk: Uint8Array) => Effect.tryPromise({ try: () => writer.write(chunk), catch: failed("sink", path) })).pipe(
          Sink.mapEffect(() => Effect.tryPromise({ try: () => writer.finish(), catch: failed("sink", path) })),
          Sink.map((upload) => void uploads.set(path, upload))
        )
      }))
  }
}))

/**
 * A Worker's requests only ever reach the public internet, so there's no
 * private network to protect and no need to spend a request on DNS. This
 * answers every name with one public address; `fetch` finds the real one.
 */
// oxlint-disable-next-line effecttsgo/experimental-api-usage -- for SafeFetch; see its checkHost
const PublicDns = Layer.succeed(Dns.Dns, Dns.make({ lookup: () => Effect.succeed([NetAddress.ipFromStringUnsafe("1.1.1.1")]) }))

/** The uploads, paths, DNS, bucket and Web Crypto that Aruvi's services run on. */
export const PlatformLive = Layer.mergeAll(
  UploadsLive,
  Path.layer,
  PublicDns,
  R2Live,
  Digest.layerWebCrypto,
  Kdf.layerWebCrypto,
  Aead.layerWebCrypto,
  Mac.layerWebCrypto
).pipe(Layer.provideMerge(SecureRandom.layerWebCrypto))

/** The Durable Object's own SQLite database. It has no file, so it takes no name. */
// oxlint-disable-next-line effecttsgo/lazy-effect -- called with a file name, as on Bun
export const SqliteLive = (): Layer.Layer<SqlClient.SqlClient> =>
  Layer.unwrap(Effect.map(DurableStorage, (storage) => SqliteClient.layer({ storage })))

/** SQLite can't write a copy of itself here, since there's no disk. Cloudflare keeps 30 days of history instead. */
export const canCopyDatabase = false

/** Cloudflare's history of the database doesn't cover files, so theirs is kept as long: going back brings them back too. */
export const KEEP_DELETED_FILES = 30 * DAY

/** Cloudflare tunes SQLite itself and refuses pragmas that would change it. */
export const beforeMigrations = Effect.void
export const afterMigrations = Effect.void

/** The install's secret lives in the Durable Object's key-value storage, beside the database. */
export const secretStoreLayer = Layer.effect(
  SecretStore,
  Effect.gen(function*() {
    const storage = yield* DurableStorage
    const key = INSTALL_SECRET
    return SecretStore.of({
      getOrCreate: (create) =>
        Effect.gen(function*() {
          const stored = yield* Effect.promise(() => storage.get<string>(key))
          if (stored !== undefined) return stored
          const created = yield* create
          yield* Effect.promise(() => storage.put(key, created))
          return created
        })
    })
  })
)

/** File responses, ETags and the rest a router needs. */
export const HttpServicesLive = Layer.mergeAll(HttpPlatform.layer, Etag.layerWeak).pipe(
  Layer.provideMerge(Layer.mergeAll(UploadsLive, Path.layer))
)
