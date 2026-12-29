import { Effect, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { BadRequest, Conflict, NotFound } from "@aruvi/api/Errors"
import { findFolderByPath, type Folder, folderPaths, splitFolderPath } from "@aruvi/api/domain/Item"
import { decodeRows, inList, newId } from "../Database.ts"
import { parseSearch } from "@aruvi/api/domain/SearchQuery"
import { type Caller, type ChangeRunner, orDie, quote } from "./Changes.ts"
import { countItems } from "./Search.ts"

const decodeFolderRows = decodeRows(Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  parent_id: Schema.NullOr(Schema.String),
  query: Schema.NullOr(Schema.String),
  created_at: Schema.Finite,
  item_count: Schema.Finite
}))

const cleanFolderName = (name: string) => name.trim().replace(/\s+/g, " ").slice(0, 100)

const MAX_QUERY = 500
const MAX_FILED = 1000

/** A smart folder's search, or the reason it can't be one. */
const cleanQuery = (query: string) => {
  const cleaned = query.trim().replace(/\s+/g, " ")
  if (cleaned === "") return Effect.fail(new BadRequest({ message: "A smart folder needs a search." }))
  if (cleaned.length > MAX_QUERY) return Effect.fail(new BadRequest({ message: `A smart folder's search can be at most ${MAX_QUERY} characters.` }))
  return Effect.succeed(cleaned)
}

const kindOf = (folder: { query: string | null }) => folder.query === null ? "folder" : "smart folder"

/** Each `folder:` filter as the folders it names: a folder whose path ends with it, such as `design` or `work/design`. */
export const folderFilterRoots = (folders: ReadonlyArray<Folder>, filters: ReadonlyArray<string>) => {
  // Smart folders hold no items, so `folder:` only looks at real ones.
  const paths = [...folderPaths(folders.filter((folder) => folder.query === null))].map(([id, names]) => [id, names.map((name) => name.toLowerCase())] as const)
  return filters.map((filter) => {
    const wanted = splitFolderPath(filter.toLowerCase())
    return paths
      .filter(([, names]) => wanted.length > 0 && wanted.every((name, i) => names[names.length - wanted.length + i] === name))
      .map(([id]) => id)
  })
}

/** What a smart folder searches for, narrowed by more words or filters. */
export const smartSearch = (folders: ReadonlyArray<Folder>, query: string) => {
  const filters = parseSearch(query)
  return { query, ...folderRootsOf(folders, filters.folders, filters.not.folders) }
}

/** The folders that `folder:` and `-folder:` filters name, for a search. */
export const folderRootsOf = (folders: ReadonlyArray<Folder>, wanted: ReadonlyArray<string>, unwanted: ReadonlyArray<string>) => ({
  folderRoots: wanted.length === 0 ? undefined : folderFilterRoots(folders, wanted),
  notFolderRoots: unwanted.length === 0 ? undefined : folderFilterRoots(folders, unwanted)
})

/**
 * A library's nested folders, and smart folders: saved searches that sit
 * beside them and always show what matches. Every change goes through the
 * change runner, so it shows in the activity log and can be undone.
 */
export const makeFolders = (sql: SqlClient.SqlClient, change: ChangeRunner["change"]) => {
  /** Every folder, without counting what smart folders match. */
  const folderRows = Effect.fnUntraced(function*(userId: string) {
    const rows = yield* orDie(sql`
      SELECT f.id, f.name, f.parent_id, f.query, f.created_at,
        (SELECT COUNT(*) FROM items i WHERE i.user_id = f.user_id AND i.folder_id = f.id AND i.state = 'active') AS item_count
      FROM folders f WHERE f.user_id = ${userId} ORDER BY f.name COLLATE NOCASE
    `).pipe(Effect.flatMap(decodeFolderRows))
    return rows.map((row): Folder => ({
      id: row.id,
      name: row.name,
      parentId: row.parent_id,
      query: row.query,
      itemCount: row.item_count,
      createdAt: row.created_at
    }))
  })

  const listFolders = Effect.fn("Library.listFolders")(function*(userId: string) {
    const folders = yield* folderRows(userId)
    return yield* Effect.forEach(folders, (folder) =>
      folder.query === null
        ? Effect.succeed(folder)
        : orDie(countItems(userId, smartSearch(folders, folder.query))).pipe(Effect.map((itemCount) => ({ ...folder, itemCount }))))
  })

  /** Any folder, smart ones too, by id or path. An empty path or `/` is the top level, `null`. */
  const findFolder = Effect.fnUntraced(function*(userId: string, ref: string | null | undefined) {
    if (ref === undefined || ref === null) return ref
    if (splitFolderPath(ref).length === 0) return null
    const folders = yield* folderRows(userId)
    const id = folders.some((folder) => folder.id === ref) ? ref : findFolderByPath(folders, ref)
    const found = folders.find((folder) => folder.id === id)
    if (found === undefined) return yield* new NotFound({ message: `There's no folder called ${quote(ref)}.` })
    return found
  })

  /** A folder to put things in. Smart folders fill themselves, so they don't count. */
  const resolveFolder = Effect.fnUntraced(function*(userId: string, ref: string | null | undefined) {
    const folder = yield* findFolder(userId, ref)
    if (folder === null || folder === undefined) return folder
    if (folder.query !== null) {
      return yield* new BadRequest({ message: `${quote(folder.name)} is a smart folder. It shows whatever matches its search, so nothing goes in it.` })
    }
    return folder.id
  })

  /** A folder's name as a change summary says it. */
  const folderName = (userId: string, id: string | null | undefined) =>
    id === null || id === undefined
      ? Effect.succeed("no folder")
      : orDie(sql<{ name: string }>`SELECT name FROM folders WHERE id = ${id} AND user_id = ${userId}`).pipe(
        Effect.map(([row]) => quote(row?.name ?? "folder"))
      )

  const checkFolderName = Effect.fnUntraced(function*(userId: string, name: string, parentId: string | null, exceptId?: string) {
    if (name === "") return yield* new BadRequest({ message: "A folder needs a name." })
    if (name.includes("/")) return yield* new BadRequest({ message: "Folder names can't have a / in them." })
    const clash = yield* orDie(sql<{ id: string }>`
      SELECT id FROM folders WHERE user_id = ${userId} AND name = ${name} COLLATE NOCASE
        AND parent_id IS ${parentId} AND id != ${exceptId ?? ""}
    `)
    if (clash.length > 0) return yield* new Conflict({ message: `There's already a folder called ${quote(name)} here.` })
  })

  const getFolder = (userId: string, id: string) =>
    listFolders(userId).pipe(
      Effect.flatMap((folders) => {
        const folder = folders.find((f) => f.id === id)
        return folder === undefined ? Effect.fail(new NotFound({ message: "That folder doesn't exist." })) : Effect.succeed(folder)
      })
    )

  const createFolder = Effect.fn("Library.createFolder")(function*(
    caller: Caller,
    input: {
      name: string
      parentId?: string | null | undefined
      query?: string | undefined
      /** Items to file in the new folder, in the same change. */
      itemIds?: ReadonlyArray<string> | undefined
    }
  ) {
    const query = input.query === undefined ? null : yield* cleanQuery(input.query)
    const itemIds = [...new Set(input.itemIds ?? [])]
    if (query !== null && itemIds.length > 0) {
      return yield* new BadRequest({ message: "Nothing can be filed in a smart folder. It shows whatever matches its search." })
    }
    if (itemIds.length > MAX_FILED) return yield* new BadRequest({ message: `A new folder can take at most ${MAX_FILED} items at once.` })
    const filed = itemIds.length === 0 ? [] : yield* orDie(sql<{ id: string }>`
      SELECT id FROM items WHERE user_id = ${caller.userId} AND state != 'trashed' AND ${inList(sql, "id", itemIds)}
    `)
    if (filed.length < itemIds.length) return yield* new NotFound({ message: "Some of those items aren't in your library." })
    const names = splitFolderPath(input.name).map(cleanFolderName)
    const last = names.pop()
    if (last === undefined) return yield* new BadRequest({ message: "A folder needs a name." })
    const folders = yield* folderRows(caller.userId)
    // Parents that already exist are used as they are; the rest are made with the folder, in one change.
    let parentId = (yield* resolveFolder(caller.userId, input.parentId)) ?? null
    const missing: Array<string> = []
    for (const name of names) {
      const smart = missing.length > 0
        ? undefined
        : folders.find((folder) => folder.parentId === parentId && folder.query !== null && folder.name.toLowerCase() === name.toLowerCase())
      if (smart !== undefined) {
        return yield* new BadRequest({ message: `${quote(smart.name)} is a smart folder. It shows whatever matches its search, so nothing goes in it.` })
      }
      const existing = missing.length > 0
        ? undefined
        : folders.find((folder) => folder.parentId === parentId && folder.query === null && folder.name.toLowerCase() === name.toLowerCase())
      if (existing !== undefined) parentId = existing.id
      else missing.push(name)
    }
    if (missing.length === 0) yield* checkFolderName(caller.userId, last, parentId)
    const id = newId()
    const { change: result } = yield* change(caller, "create-folder", (recorder) =>
      Effect.gen(function*() {
        let parent = parentId
        for (const name of missing) {
          const made = newId()
          yield* recorder.insertFolder({ id: made, name, parentId: parent })
          parent = made
        }
        yield* recorder.insertFolder({ id, name: last, parentId: parent, query })
        for (const item of filed) yield* recorder.updateItem(item.id, { folder_id: id })
        const created = `Created the ${kindOf({ query })} ${quote([...missing, last].join("/"))}`
        return { result: undefined, summary: filed.length === 0 ? created : `${created} with ${filed.length === 1 ? "1 item" : `${filed.length} items`}` }
      }))
    return { folder: yield* getFolder(caller.userId, id), change: result }
  })

  const descendants = (userId: string, id: string) =>
    orDie(sql<{ id: string }>`
      WITH RECURSIVE tree(id) AS (
        SELECT id FROM folders WHERE id = ${id} AND user_id = ${userId}
        UNION ALL SELECT f.id FROM folders f JOIN tree ON f.parent_id = tree.id
      ) SELECT id FROM tree
    `).pipe(Effect.map((rows) => new Set(rows.map((row) => row.id))))

  const updateFolder = Effect.fn("Library.updateFolder")(function*(
    caller: Caller,
    id: string,
    input: { name?: string | undefined; parentId?: string | null | undefined; query?: string | undefined }
  ) {
    const folder = yield* getFolder(caller.userId, id)
    if (input.query !== undefined && folder.query === null) {
      return yield* new BadRequest({ message: "Only smart folders have a search." })
    }
    const query = input.query === undefined ? folder.query : yield* cleanQuery(input.query)
    const name = input.name === undefined ? folder.name : cleanFolderName(input.name)
    const parentId = input.parentId === undefined ? folder.parentId : (yield* resolveFolder(caller.userId, input.parentId)) ?? null
    if (parentId !== null && (yield* descendants(caller.userId, id)).has(parentId)) {
      return yield* new BadRequest({ message: "A folder can't go inside itself." })
    }
    yield* checkFolderName(caller.userId, name, parentId, id)
    const target = yield* folderName(caller.userId, parentId)
    const { change: result } = yield* change(caller, "update-folder", (recorder) =>
      recorder.updateFolder(id, { name, parent_id: parentId, ...(query === folder.query ? {} : { query }) }).pipe(
        Effect.as({
          result: undefined,
          summary: name !== folder.name
            ? `Renamed the ${kindOf(folder)} ${quote(folder.name)} to ${quote(name)}`
            : query !== folder.query
            ? `Changed the search in the smart folder ${quote(folder.name)} to ${quote(query ?? "")}`
            : `Moved the ${kindOf(folder)} ${quote(folder.name)} into ${parentId === null ? "the top level" : target}`
        })
      ))
    return { folder: yield* getFolder(caller.userId, id), change: result }
  })

  const deleteFolder = Effect.fn("Library.deleteFolder")(function*(caller: Caller, id: string) {
    const folder = yield* getFolder(caller.userId, id)
    const { change: result } = yield* change(caller, "delete-folder", (recorder) =>
      Effect.gen(function*() {
        // Its items and subfolders move up one level, so nothing is lost.
        const items = yield* sql<{ id: string }>`SELECT id FROM items WHERE folder_id = ${id} AND user_id = ${caller.userId}`
        for (const item of items) yield* recorder.updateItem(item.id, { folder_id: folder.parentId })
        const children = yield* sql<{ id: string }>`SELECT id FROM folders WHERE parent_id = ${id} AND user_id = ${caller.userId}`
        for (const child of children) yield* recorder.updateFolder(child.id, { parent_id: folder.parentId })
        yield* recorder.deleteFolder(id)
        return { result: undefined, summary: `Deleted the ${kindOf(folder)} ${quote(folder.name)}` }
      }))
    return result
  })

  return { listFolders, folderRows, findFolder, resolveFolder, folderName, createFolder, updateFolder, deleteFolder }
}
