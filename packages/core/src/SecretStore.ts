import { Context, Effect, FileSystem, Layer, Path } from "effect"
import { AppConfig } from "./AppConfig.ts"

/** Keeps the install's one secret, apart from the library, so an export or backup of the library doesn't carry it. */
export class SecretStore extends Context.Service<SecretStore, {
  /** The stored secret, or the one `create` makes on the first run. */
  readonly getOrCreate: (create: Effect.Effect<string>) => Effect.Effect<string>
}>()("aruvi/SecretStore") {
  /** A file in the data directory that only Aruvi's user can read. */
  static readonly layerDisk = Layer.effect(
    SecretStore,
    Effect.gen(function*() {
      const config = yield* AppConfig
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const file = path.join(config.dataDir, "auth-secret")
      return SecretStore.of({
        getOrCreate: (create) =>
          Effect.gen(function*() {
            if (yield* fs.exists(file)) return (yield* fs.readFileString(file)).trim()
            yield* fs.makeDirectory(config.dataDir, { recursive: true, mode: 0o700 })
            const created = yield* create
            yield* fs.writeFileString(file, created, { mode: 0o600 })
            return created
          }).pipe(Effect.orDie)
      })
    })
  )
}
