import { Context, Effect, Layer, Schema, Stream } from "effect"
import { FilesBucket, makePartWriter } from "../Platform.ts"

export class StorageError extends Schema.TaggedError<StorageError>()("StorageError", {
  message: Schema.String,
  cause: Schema.Defect()
}) {}

/** Where saved images, PDFs and snapshots live: the R2 bucket. Keys are `<user id>/<file id>.<ext>`. */
export class FileStorage extends Context.Service<FileStorage, {
  readonly put: (key: string, bytes: Uint8Array, mimeType: string) => Effect.Effect<void, StorageError>
  /** Stores a file as it comes in, so a large one is never all in memory. When that fails, none of it is kept. */
  readonly write: <E>(key: string, stream: Stream.Stream<Uint8Array, E>, mimeType: string) => Effect.Effect<void, StorageError | E>
  /** The file's bytes, read as the stream is consumed. Fails first if the file is missing. */
  readonly get: (key: string) => Effect.Effect<Stream.Stream<Uint8Array, StorageError>, StorageError>
  readonly remove: (key: string) => Effect.Effect<void>
}>()("aruvi/FileStorage") {
  static readonly layer = Layer.effect(
    FileStorage,
    Effect.map(FilesBucket, (bucket) => {
      const attempt = <A>(message: string, run: () => Promise<A>) =>
        Effect.tryPromise({ try: run, catch: (cause) => new StorageError({ message, cause }) })
      const notSaved = "Couldn't save the file to storage."
      const missing = "The file is missing from storage."
      return FileStorage.of({
        put: (key, bytes, mimeType) => Effect.asVoid(attempt(notSaved, () => bucket.put(key, bytes, { httpMetadata: { contentType: mimeType } }))),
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
                evaluate: () => object.body,
                onError: (cause) => new StorageError({ message: "The file couldn't be read from storage.", cause })
              }))),
        remove: (key) =>
          attempt("Couldn't remove the file.", () => bucket.delete(key)).pipe(
            Effect.catchCause((cause) => Effect.logWarning("Couldn't remove a stored file", cause))
          )
      })
    })
  )
}
