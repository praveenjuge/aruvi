import { findFolderByPath, splitFolderPath } from "@aruvi/api/domain/Item"
import { Effect, Option } from "effect"
import { Argument, Command, Flag } from "effect/cli"
import { folderTree } from "./Format.ts"
import { fail, print, reason } from "./Root.ts"
import { Aruvi } from "./Session.ts"

/** A folder's id from its path, such as `work/design`, or its id. `/` is the top level, `null`. */
const resolveFolder = Effect.fnUntraced(function*(input: string) {
  if (splitFolderPath(input).length === 0) return null
  const folders = yield* (yield* Aruvi).call((client) => client.folders.list())
  const found = folders.some((folder) => folder.id === input) ? input : findFolderByPath(folders, input)
  if (found === undefined) return yield* fail(`There's no folder called ${input}. See \`aruvi folders ls\`.`)
  return found
})

const folderArg = Argument.String("folder").pipe(Argument.withDescription("A folder path such as work/design, or its id"))

const ls = Command.make(
  "ls",
  {},
  Effect.fn("aruvi.folders.ls")(function*() {
    const folders = yield* (yield* Aruvi).call((client) => client.folders.list())
    yield* print(folders, (all) => all.length === 0 ? "No folders yet. Make one with `aruvi folders create <name>`." : folderTree(all))
  })
).pipe(Command.withAlias("list"), Command.withDescription("List your folders, with how many items each holds"))

const create = Command.make(
  "create",
  {
    path: Argument.String("path").pipe(Argument.withDescription("The new folder, such as work/design. Missing parents are made too.")),
    search: Flag.String("search").pipe(
      Flag.withDescription("Make a smart folder that always shows what this search matches, such as \"tag:design is:archived\""),
      Flag.optional
    ),
    reason
  },
  Effect.fn("aruvi.folders.create")(function*({ path, search, reason }) {
    const saved = yield* (yield* Aruvi).call((client) =>
      client.folders.create({ payload: { name: path, query: Option.getOrUndefined(search), reason: Option.getOrUndefined(reason) } }))
    yield* print(saved, (s) => s.change.summary)
  })
).pipe(Command.withDescription("Make a folder, or a smart folder with --search"))

const search = Command.make(
  "search",
  {
    folder: folderArg,
    query: Argument.String("search").pipe(Argument.withDescription("The new search, such as \"tag:design is:archived\"")),
    reason
  },
  Effect.fn("aruvi.folders.search")(function*({ folder, query, reason }) {
    const id = yield* resolveFolder(folder)
    if (id === null) return yield* fail("The top level has no search.")
    const saved = yield* (yield* Aruvi).call((client) =>
      client.folders.update({ params: { id }, payload: { query, reason: Option.getOrUndefined(reason) } }))
    yield* print(saved, (s) => s.change.summary)
  })
).pipe(Command.withDescription("Change what a smart folder searches for"))

const rename = Command.make(
  "rename",
  { folder: folderArg, name: Argument.String("name").pipe(Argument.withDescription("The new name")), reason },
  Effect.fn("aruvi.folders.rename")(function*({ folder, name, reason }) {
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
  Effect.fn("aruvi.folders.move")(function*({ folder, parent, reason }) {
    const id = yield* resolveFolder(folder)
    if (id === null) return yield* fail("The top level can't be moved.")
    const saved = yield* (yield* Aruvi).call((client) =>
      client.folders.update({ params: { id }, payload: { parentId: parent, reason: Option.getOrUndefined(reason) } }))
    yield* print(saved, (s) => s.change.summary)
  })
).pipe(Command.withDescription("Move a folder into another one"))

const remove = Command.make(
  "delete",
  { folder: folderArg },
  Effect.fn("aruvi.folders.delete")(function*({ folder }) {
    const id = yield* resolveFolder(folder)
    if (id === null) return yield* fail("The top level can't be deleted.")
    const change = yield* (yield* Aruvi).call((client) => client.folders.delete({ params: { id }, query: {} }))
    yield* print(change, (c) => c.summary)
  })
).pipe(Command.withDescription("Delete a folder. Its items and subfolders move up one level."))

export const folders = Command.make("folders").pipe(
  Command.withDescription("List and organize folders"),
  Command.withSubcommands([ls, create, search, rename, move, remove])
)
