import type { Folder } from "@aruvi/api/domain/Item"
import { Effect, Option } from "effect"
import { Argument, Command } from "effect/cli"
import { folderPaths, folderTree } from "./Format.ts"
import { print } from "./Root.ts"
import { Aruvi, fail } from "./Session.ts"
import { reason } from "./Shared.ts"

/** Finds a folder by id or by path such as `work/design`. `/` is the top level, `null`. */
export const findFolder = (folders: ReadonlyArray<Folder>, input: string): string | null | undefined => {
  if (input.trim() === "/") return null
  if (folders.some((folder) => folder.id === input)) return input
  const wanted = input.trim().replace(/^\/+|\/+$/g, "")
  const paths = [...folderPaths(folders)]
  const exact = paths.find(([, path]) => path === wanted)
  if (exact !== undefined) return exact[0]
  const loose = paths.filter(([, path]) => path.toLowerCase() === wanted.toLowerCase())
  return loose.length === 1 ? loose[0]![0] : undefined
}

export const resolveFolder = Effect.fnUntraced(function*(input: string) {
  const folders = yield* (yield* Aruvi).call((client) => client.folders.list())
  const found = findFolder(folders, input)
  if (found === undefined) return yield* fail(`There's no folder called ${input}. See \`aruvi folders ls\`.`)
  return found
})

/** A `--folder` flag's folder id, `null` for the top level, or `undefined` when it wasn't given. */
export const resolveFolderFlag = (folder: Option.Option<string>) =>
  Option.isNone(folder) ? Effect.undefined : resolveFolder(folder.value)

const folderArg = Argument.String("folder").pipe(Argument.withDescription("A folder path such as work/design, or its id"))

const ls = Command.make("ls", {}, () =>
  Effect.gen(function*() {
    const folders = yield* (yield* Aruvi).call((client) => client.folders.list())
    yield* print(folders, (all) => all.length === 0 ? "No folders yet. Make one with `aruvi folders create <name>`." : folderTree(all))
  })).pipe(Command.withAlias("list"), Command.withDescription("List your folders, with how many items each holds"))

const create = Command.make(
  "create",
  { path: Argument.String("path").pipe(Argument.withDescription("The new folder, such as work/design. Missing parents are made too.")), reason },
  Effect.fn(function*({ path, reason }) {
    const aruvi = yield* Aruvi
    const folders = yield* aruvi.call((client) => client.folders.list())
    const names = path.split("/").map((name) => name.trim()).filter((name) => name !== "")
    if (names.length === 0) return yield* fail("Give the folder a name.")
    const made: Array<{ folder: Folder; change: { activityId: string | null; summary: string } }> = []
    let parentId: string | null = null
    for (const name of names) {
      const existing = folders.find((folder) => folder.parentId === parentId && folder.name.toLowerCase() === name.toLowerCase())
      if (existing !== undefined) {
        parentId = existing.id
        continue
      }
      const saved = yield* aruvi.call((client) => client.folders.create({ payload: { name, parentId, reason: Option.getOrUndefined(reason) } }))
      made.push(saved)
      parentId = saved.folder.id
    }
    yield* print(made, (all) => all.length === 0 ? `${names.join("/")} is already there.` : all.map((saved) => saved.change.summary).join("\n"))
  })
).pipe(Command.withDescription("Make a folder"))

const rename = Command.make(
  "rename",
  { folder: folderArg, name: Argument.String("name").pipe(Argument.withDescription("The new name")), reason },
  Effect.fn(function*({ folder, name, reason }) {
    const id = yield* resolveFolder(folder)
    if (id === null) return yield* fail("The top level can't be renamed.")
    const saved = yield* (yield* Aruvi).call((client) =>
      client.folders.update({ params: { id }, payload: { name, reason: Option.getOrUndefined(reason) } }))
    yield* print(saved, (s) => s.change.summary)
  })
).pipe(Command.withDescription("Rename a folder"))

const move = Command.make(
  "move",
  { folder: folderArg, parent: Argument.String("parent").pipe(Argument.withDescription("The folder to move it into, or / for the top level")), reason },
  Effect.fn(function*({ folder, parent, reason }) {
    const id = yield* resolveFolder(folder)
    if (id === null) return yield* fail("The top level can't be moved.")
    const parentId = yield* resolveFolder(parent)
    const saved = yield* (yield* Aruvi).call((client) =>
      client.folders.update({ params: { id }, payload: { parentId, reason: Option.getOrUndefined(reason) } }))
    yield* print(saved, (s) => s.change.summary)
  })
).pipe(Command.withDescription("Move a folder into another one"))

const remove = Command.make(
  "delete",
  { folder: folderArg },
  Effect.fn(function*({ folder }) {
    const id = yield* resolveFolder(folder)
    if (id === null) return yield* fail("The top level can't be deleted.")
    const change = yield* (yield* Aruvi).call((client) => client.folders.delete({ params: { id } }))
    yield* print(change, (c) => c.summary)
  })
).pipe(Command.withDescription("Delete a folder. Its items and subfolders move up one level."))

export const folders = Command.make("folders").pipe(
  Command.withDescription("List and organize folders"),
  Command.withSubcommands([ls, create, rename, move, remove])
)
