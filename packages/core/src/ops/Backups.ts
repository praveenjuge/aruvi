import { Clock, Config, DateTime, Effect, FileSystem, Option, Path } from "effect"
import { SqlClient } from "effect/sql"
import { AppConfig } from "../AppConfig.ts"

/** Days of daily database backups to keep, from `ARUVI_BACKUP_DAYS`. `0` turns them off. */
export const backupDays = Config.Int("ARUVI_BACKUP_DAYS").pipe(Config.withDefault(7))

const NAME = /^aruvi-\d{4}-\d{2}-\d{2}\.db$/

/**
 * A copy of the database as it is now, written by SQLite itself, so it's
 * consistent even while Aruvi runs. It goes to a temporary name first, so
 * a backup that stops halfway never looks like a whole one.
 */
export const backupTo = Effect.fn("Backups.backupTo")(function*(target: string) {
  const sql = yield* SqlClient.SqlClient
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  yield* fs.makeDirectory(path.dirname(target), { recursive: true, mode: 0o700 })
  const partial = `${target}.partial`
  yield* fs.remove(partial, { force: true })
  yield* sql`VACUUM INTO ${partial}`
  // The copy holds everyone's library and sign-ins, so only Aruvi's user may read it.
  yield* fs.chmod(partial, 0o600)
  yield* fs.rename(partial, target)
})

/** Where daily backups go: `backups/` in the data directory. */
export const backupsDir = Effect.map(Effect.all([AppConfig, Path.Path]), ([config, path]) => path.join(config.dataDir, "backups"))

/**
 * Today's backup, unless there's one already, then drops all but the newest
 * `days`. Safe to run any number of times a day.
 */
export const dailyBackup = Effect.fn("Backups.daily")(function*(days: number) {
  if (days <= 0) return undefined
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const dir = yield* backupsDir
  const today = DateTime.formatIsoDate(DateTime.makeUnsafe(yield* Clock.currentTimeMillis))
  const target = path.join(dir, `aruvi-${today}.db`)
  const made = !(yield* fs.exists(target))
  if (made) yield* backupTo(target)
  const kept = (yield* fs.readDirectory(dir)).filter((name) => NAME.test(name)).sort().reverse()
  for (const name of kept.slice(days)) yield* fs.remove(path.join(dir, name))
  return made ? target : undefined
})

/** When the newest daily backup was made, in ms, or `null` when there's none. */
export const lastBackupAt = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const dir = yield* backupsDir
  if (!(yield* fs.exists(dir))) return null
  const [newest] = (yield* fs.readDirectory(dir)).filter((name) => NAME.test(name)).sort().reverse()
  if (newest === undefined) return null
  const info = yield* fs.stat(path.join(dir, newest))
  return Option.match(info.mtime, { onNone: () => null, onSome: (date) => date.getTime() })
}).pipe(Effect.orElseSucceed(() => null))
