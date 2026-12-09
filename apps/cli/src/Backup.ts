import { AppConfig } from "@aruvi/core/AppConfig"
import { ClientLayer } from "@aruvi/core/Database"
import { backupTo } from "@aruvi/core/ops/Backups"
import { Effect, FileSystem, Layer, Path } from "effect"
import { Argument, Command } from "effect/cli"
import { fail, print } from "./Root.ts"

/**
 * A copy of this machine's Aruvi database, safe to take while `aruvi serve`
 * runs. Reads the same ARUVI_DATA_DIR as the server.
 */
export const backup = Command.make(
  "backup",
  { file: Argument.String("file").pipe(Argument.withDescription("Where to write the copy, such as aruvi-backup.db")) },
  Effect.fn("aruvi.backup")(function*({ file }) {
    const config = yield* AppConfig.fromEnv
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    if (!(yield* fs.exists(config.databasePath))) {
      return yield* fail(`There's no Aruvi database at ${config.databasePath}. Run this with the same ARUVI_DATA_DIR as \`aruvi serve\`.`)
    }
    const target = path.resolve(file)
    if (yield* fs.exists(target)) return yield* fail(`${target} already exists. Choose a new file name.`)
    yield* backupTo(target).pipe(
      Effect.provide(ClientLayer.pipe(Layer.provide(Layer.succeed(AppConfig, config)))),
      Effect.catchTags({
        PlatformError: (error) => fail(`Couldn't write the backup: ${error.message}`),
        SqlError: (error) => fail(`Couldn't back up the database: ${error.message}`)
      })
    )
    yield* print({ file: target }, () => `Backed up the database to ${target}. ${config.s3 === undefined ? `Copy ${config.filesDir} too for images, PDFs and snapshots.` : "Images, PDFs and snapshots stay in your S3 bucket."}`)
  })
).pipe(
  Command.withDescription("Copy this machine's Aruvi database to a file, safely while the server runs. Restore by stopping Aruvi and putting the copy in place of aruvi.db."),
  Command.withExamples([{ command: "aruvi backup ~/aruvi-$(date +%F).db", description: "Back up to a dated file" }])
)
