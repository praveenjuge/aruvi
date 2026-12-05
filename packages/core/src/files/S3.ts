import { Context, type Effect, Schema, type Stream } from "effect"
import type { S3Config } from "../AppConfig.ts"

/** A bucket operation failed. `FileStorage` words it for people. */
export class S3Error extends Schema.TaggedError<S3Error>()("S3Error", { cause: Schema.Defect() }) {}

/** One S3-compatible bucket. */
export interface S3Bucket {
  readonly put: (key: string, bytes: Uint8Array, mimeType: string) => Effect.Effect<void, S3Error>
  readonly stream: (key: string) => Stream.Stream<Uint8Array, S3Error>
  readonly remove: (key: string) => Effect.Effect<void, S3Error>
}

/** Opens S3-compatible buckets. The runtime's implementation comes from `Platform.ts`. */
export class S3 extends Context.Service<S3, {
  readonly bucket: (config: S3Config) => S3Bucket
}>()("aruvi/S3") {}
