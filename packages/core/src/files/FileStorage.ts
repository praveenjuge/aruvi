import { Context, Effect, Layer, Option, Schema, Stream } from "effect"
import { FilesBucket, makePartWriter } from "../Platform.ts"

export class StorageError extends Schema.TaggedError<StorageError>()("StorageError", {
  message: Schema.String,
  cause: Schema.Defect()
}) {}

const isZipped = (key: string) => key.endsWith(".gz")
type Zipping = ReadableWritablePair<Uint8Array, Uint8Array>
const zip = async (bytes: Uint8Array) =>
  new Uint8Array(await new Response(new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream("gzip") as Zipping)).arrayBuffer())

/**
 * Where saved images, PDFs and snapshots live: the R2 bucket. Keys are
 * `<user id>/<file id>.<ext>`. One that ends in `.gz` is zipped on its way
 * in, and opened again by `get`.
 */
export class FileStorage extends Context.Service<FileStorage, {
  /** Answers with the room it takes. */
  readonly put: (key: string, bytes: Uint8Array, mimeType: string) => Effect.Effect<number, StorageError>
  /** Stores a file as it comes in, so a large one is never all in memory. When that fails, none of it is kept. */
  readonly write: <E>(key: string, stream: Stream.Stream<Uint8Array, E>, mimeType: string) => Effect.Effect<void, StorageError | E>
  /** The file's bytes, read as the stream is consumed. Fails first if the file is missing. */
  readonly get: (key: string) => Effect.Effect<Stream.Stream<Uint8Array, StorageError>, StorageError>
  readonly remove: (key: string) => Effect.Effect<void>
  /** Removes any number of files, a thousand to a request. */
  readonly removeAll: (keys: ReadonlyArray<string>) => Effect.Effect<void, StorageError>
  /** The keys in a person's folder that were written before `time`, a page at a time. */
  readonly olderThan: (userId: string, time: number) => Stream.Stream<ReadonlyArray<string>, StorageError>
}>()("aruvi/FileStorage") {
  static readonly layer = Layer.effect(
    FileStorage,
    Effect.map(FilesBucket, (bucket) => {
      const attempt = <A>(message: string, run: () => Promise<A>) =>
        Effect.tryPromise({ try: run, catch: (cause) => new StorageError({ message, cause }) })
      const notSaved = "Couldn't save the file to storage."
      const missing = "The file is missing from storage."
      return FileStorage.of({
        put: (key, bytes, mimeType) =>
          attempt(notSaved, async () => {
            const stored = isZipped(key) ? await zip(bytes) : bytes
            await bucket.put(key, stored, { httpMetadata: { contentType: mimeType } })
            return stored.byteLength
          }),
        write: (key, stream, mimeType) =>
          Effect.suspend(() => {
            const writer = makePartWriter(bucket, key, mimeType)
            return Stream.runForEach(stream, (chunk) => attempt(notSaved, () => writer.write(chunk))).pipe(
              Effect.andThen(attempt(notSaved, writer.finish)),
              Effect.onError(() => Effect.promise(() => writer.abort().catch(() => undefined)))
            )
          }),
        get: (key) =>
          Effect.flatMap(attempt(missing, () => bucket.get(key)), (object) =>
            object === null
              ? Effect.fail(new StorageError({ message: missing, cause: key }))
              : Effect.succeed(Stream.fromReadableStream({
                evaluate: () => isZipped(key) ? object.body.pipeThrough(new DecompressionStream("gzip") as Zipping) : object.body,
                onError: (cause) => new StorageError({ message: "The file couldn't be read from storage.", cause })
              }))),
        remove: (key) =>
          attempt("Couldn't remove the file.", () => bucket.delete(key)).pipe(
            Effect.catchCause((cause) => Effect.logWarning("Couldn't remove a stored file", cause))
          ),
        removeAll: (keys) =>
          Effect.forEach(Array.from({ length: Math.ceil(keys.length / 1000) }, (_, n) => keys.slice(n * 1000, (n + 1) * 1000)), (page) =>
            attempt("Couldn't remove the files.", () => bucket.delete(page)), { discard: true }),
        olderThan: (userId, time) =>
          Stream.paginate(undefined as string | undefined, (cursor) =>
            Effect.map(attempt("Couldn't list the files.", () => bucket.list({ prefix: `${userId}/`, ...(cursor === undefined ? {} : { cursor }) })), (page) => [
              [page.objects.filter(({ uploaded }) => uploaded.getTime() < time).map(({ key }) => key)],
              page.truncated ? Option.some(page.cursor) : Option.none()
            ]))
      })
    })
  )
}
