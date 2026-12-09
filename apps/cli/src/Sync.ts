import type { SyncFile } from "@aruvi/api/LibraryApi"
import { Console, Effect, FileSystem, Option, Path, Schedule, Schema } from "effect"
import { Argument, Command, Flag } from "effect/cli"
import { fail, print } from "./Root.ts"
import { Aruvi } from "./Session.ts"

/** What the folder holds, by item id: the file written for it and the version it was written at. */
const SyncState = Schema.Struct({
  files: Schema.Record(Schema.String, Schema.Struct({ path: Schema.String, version: Schema.String }))
})
type SyncState = typeof SyncState.Type
const decodeState = Schema.decodeUnknownOption(Schema.fromJsonString(SyncState))

const STATE_FILE = ".aruvi-sync.json"
const BATCH = 200

/**
 * Writes the library into a folder as Markdown files, one an item in its
 * folders, and keeps it matching: changed items are written again, moved
 * ones move, and ones trashed or deleted go. It only writes Aruvi's side;
 * edits made in the folder are replaced the next time that item changes.
 */
const syncOnce = Effect.fnUntraced(function*(root: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const aruvi = yield* Aruvi
  const statePath = path.join(root, STATE_FILE)
  yield* fs.makeDirectory(root, { recursive: true }).pipe(Effect.catch(() => fail(`Couldn't make ${root}.`)))
  const stateText = yield* fs.readFileString(statePath).pipe(Effect.option)
  const state: { files: Record<string, { path: string; version: string }> } = {
    files: { ...Option.getOrElse(Option.flatMap(stateText, decodeState), (): SyncState => ({ files: {} })).files }
  }

  const { items } = yield* aruvi.call((client) => client.export.syncIndex())
  const live = new Set(items.map((item) => item.id))
  const stale = items.filter((item) => state.files[item.id]?.version !== item.version).map((item) => item.id)

  /** Paths in use, ignoring case, so two items never share a file on any system. */
  const taken = new Map(Object.entries(state.files).map(([id, file]) => [file.path.toLowerCase(), id]))
  const inside = (relative: string) => {
    const full = path.resolve(root, relative)
    return full.startsWith(path.resolve(root) + path.sep) ? full : undefined
  }
  const remove = Effect.fnUntraced(function*(relative: string) {
    const full = inside(relative)
    if (full === undefined) return
    yield* fs.remove(full).pipe(Effect.ignore)
    // Folders emptied by a move or delete go too, up to the sync folder.
    let dir = path.dirname(full)
    while (dir.startsWith(path.resolve(root) + path.sep)) {
      const left = yield* fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => ["?"]))
      if (left.length > 0) break
      yield* fs.remove(dir).pipe(Effect.ignore)
      dir = path.dirname(dir)
    }
  })

  const place = (file: SyncFile) => {
    const dir = file.folder.join("/")
    for (let n = 1; ; n++) {
      const relative = `${dir === "" ? "" : `${dir}/`}${file.name}${n === 1 ? "" : ` (${n})`}.md`
      const owner = taken.get(relative.toLowerCase())
      if (owner === undefined || owner === file.id) return relative
    }
  }

  let written = 0
  for (let n = 0; n < stale.length; n += BATCH) {
    const { files } = yield* aruvi.call((client) => client.export.syncFiles({ payload: { ids: stale.slice(n, n + BATCH) } }))
    for (const file of files) {
      const before = state.files[file.id]
      if (before !== undefined) taken.delete(before.path.toLowerCase())
      const relative = place(file)
      const full = inside(relative)
      if (full === undefined) continue
      if (before !== undefined && before.path !== relative) yield* remove(before.path)
      yield* fs.makeDirectory(path.dirname(full), { recursive: true })
      yield* fs.writeFileString(full, file.text)
      taken.set(relative.toLowerCase(), file.id)
      state.files[file.id] = { path: relative, version: file.version }
      written++
    }
  }

  let removed = 0
  for (const [id, file] of Object.entries(state.files)) {
    if (live.has(id)) continue
    yield* remove(file.path)
    delete state.files[id]
    removed++
  }
  yield* fs.writeFileString(statePath, `${JSON.stringify(state, null, 1)}\n`)
  return { written, removed, total: items.length }
}, Effect.catchTag("PlatformError", (error) => fail(`Couldn't write to the folder: ${error.message}`)))

const describe = ({ written, removed, total }: { written: number; removed: number; total: number }) =>
  written === 0 && removed === 0
    ? `Up to date: ${total} ${total === 1 ? "item" : "items"}.`
    : `Wrote ${written} ${written === 1 ? "file" : "files"}${removed > 0 ? `, removed ${removed}` : ""}. ${total} ${total === 1 ? "item" : "items"} in all.`

export const sync = Command.make(
  "sync",
  {
    folder: Argument.String("folder").pipe(Argument.withDescription("The folder to keep your library in, such as an Obsidian vault's subfolder")),
    watch: Flag.Boolean("watch").pipe(Flag.withDescription("Keep running and sync again every few minutes"), Flag.withDefault(false)),
    every: Flag.Int("every").pipe(Flag.withDescription("Minutes between syncs with --watch"), Flag.withDefault(5))
  },
  Effect.fn("aruvi.sync")(function*({ folder, watch, every }) {
    const path = yield* Path.Path
    const root = path.resolve(folder)
    if (!watch) {
      const result = yield* syncOnce(root)
      return yield* print(result, describe)
    }
    if (every < 1) return yield* fail("--every takes a number of minutes, 1 or more.")
    yield* Console.error(`Syncing to ${root} every ${every} ${every === 1 ? "minute" : "minutes"}. Press Ctrl+C to stop.`)
    yield* syncOnce(root).pipe(
      Effect.flatMap((result) => print(result, describe)),
      // A sync that fails, say while offline, is tried again next time.
      Effect.catch((error) => Console.error(String(error))),
      Effect.repeat(Schedule.spaced(`${every} minutes`))
    )
  })
).pipe(
  Command.withDescription("Keep your library as Markdown files in a folder, such as an Obsidian vault. Aruvi's side wins: edits in the folder are replaced when the item changes."),
  Command.withExamples([
    { command: "aruvi sync ~/Notes/Aruvi", description: "Write or update the folder once" },
    { command: "aruvi sync ~/Notes/Aruvi --watch", description: "Keep it in sync every 5 minutes" }
  ])
)
