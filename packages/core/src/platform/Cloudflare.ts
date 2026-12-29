import type { DurableObjectStorage, SqlStorage } from "@cloudflare/workers-types"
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
  readonly put: (key: string, bytes: Uint8Array, options: { httpMetadata: { contentType: string } }) => Promise<unknown>
  readonly get: (key: string) => Promise<{ readonly body: ReadableStream<Uint8Array> } | null>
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

/** The one bucket, whatever name is asked for. */
const R2Live = Layer.effect(S3, Effect.map(FilesBucket, (bucket) => {
  const fail = (cause: unknown) => new S3Error({ cause })
  const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: fail })
  return S3.of({
    bucket: () => ({
      put: (key, bytes, mimeType) => attempt(() => bucket.put(key, bytes, { httpMetadata: { contentType: mimeType } })).pipe(Effect.asVoid),
      stream: (key) =>
        Stream.unwrap(Effect.map(attempt(() => bucket.get(key)), (object) =>
          object === null
            ? Stream.fail(fail(`${key} isn't in the bucket.`))
            : Stream.fromReadableStream({ evaluate: () => object.body, onError: fail }))),
      remove: (key) => attempt(() => bucket.delete(key))
    })
  })
}))

/**
 * Holds an upload in memory between arriving and being saved, since there's no
 * disk. Reading a file hands its pieces over and forgets them, so a large
 * upload is never held twice.
 */
const uploads = new Map<string, Array<Uint8Array>>()
let uploadsMade = 0
const UploadsLive = Layer.sync(FileSystem.FileSystem, () => {
  const take = (path: string) =>
    Effect.suspend(() => {
      const chunks = uploads.get(path)
      if (chunks === undefined) {
        return Effect.fail(PlatformError.systemError({ _tag: "NotFound", module: "FileSystem", method: "readFile", pathOrDescriptor: path }))
      }
      uploads.delete(path)
      const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.byteLength, 0))
      let offset = 0
      for (let chunk = chunks.shift(); chunk !== undefined; chunk = chunks.shift()) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
      }
      return Effect.succeed(bytes)
    })
  return {
    ...FileSystem.makeNoop({
      makeTempDirectoryScoped: () =>
        Effect.acquireRelease(
          Effect.sync(() => `/uploads/${++uploadsMade}`),
          (dir) => Effect.sync(() => {
            for (const path of uploads.keys()) if (path.startsWith(`${dir}/`)) uploads.delete(path)
          })
        ),
      readFile: take,
      readFileString: (path) => Effect.map(take(path), (bytes) => new TextDecoder().decode(bytes))
    }),
    sink: (path) =>
      Sink.unwrap(Effect.sync(() => {
        const chunks: Array<Uint8Array> = []
        uploads.set(path, chunks)
        return Sink.forEach((chunk: Uint8Array) => Effect.sync(() => void chunks.push(chunk)))
      }))
  }
})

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
