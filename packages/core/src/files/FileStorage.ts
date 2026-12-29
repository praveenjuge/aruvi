import { Context, Effect, Layer, type PlatformError, Schema, Stream } from "effect"
import { FilesBucket, putStream } from "../Platform.ts"

export class StorageError extends Schema.TaggedError<StorageError>()("StorageError", {
  message: Schema.String,
  cause: Schema.Defect()
}) {}

/** What a file holds: its bytes, or for a large one a stream of them, so it's never all in memory. */
export type Content = Uint8Array | { readonly size: number; readonly stream: Stream.Stream<Uint8Array, PlatformError.PlatformError> }

/** Where saved images, PDFs and snapshots live: the R2 bucket. Keys are `<user id>/<file id>.<ext>`. */
export class FileStorage extends Context.Service<FileStorage, {
  readonly put: (key: string, content: Content, mimeType: string) => Effect.Effect<void, StorageError>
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
        put: (key, content, mimeType) =>
          content instanceof Uint8Array
            ? Effect.asVoid(attempt(notSaved, () => bucket.put(key, content, { httpMetadata: { contentType: mimeType } })))
            : Effect.context<never>().pipe(Effect.flatMap((context) =>
              attempt(notSaved, () => putStream(bucket, key, Stream.toReadableStreamWith(content.stream, context), content.size, mimeType)))),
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
