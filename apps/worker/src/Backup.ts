import { INSTALL_SECRET, makePartWriter } from "@aruvi/core/Platform"

/**
 * A daily copy of a whole database in the bucket, for when the database
 * itself is lost, such as by deleting the Worker. A new Aruvi given the same
 * bucket starts from the latest ones. The accounts and each library have a
 * folder of their own.
 *
 * A copy is gzipped lines of JSON. The first says how to make each table, and
 * the rest are rows. It holds everything, sign-ins included, like the bucket's
 * other files it's readable only from the owner's Cloudflare account.
 */
const FOLDER = "aruvi/backups/"
export const ACCOUNTS_BACKUPS = `${FOLDER}accounts/`
export const libraryBackups = (userId: string) => `${FOLDER}libraries/${userId}/`
const KEEP = 7
/** Text read before it's passed on, so a large library never fills the memory. */
const BATCH = 1024 * 1024

type Value = string | number | null | ArrayBuffer
interface Table {
  readonly name: string
  readonly sql: string
  readonly columns: ReadonlyArray<string>
}
interface Header {
  /** Without it every browser and agent would have to sign in again. */
  readonly secret: string | undefined
  readonly tables: ReadonlyArray<Table>
  /** Made after the rows are in. */
  readonly indexes: ReadonlyArray<string>
}
type Line = readonly [table: number, ...row: ReadonlyArray<string | number | null | { readonly base64: string }>]

const quote = (name: string) => `"${name.replaceAll("\"", "\"\"")}"`

const describe = (sql: SqlStorage): Omit<Header, "secret"> => {
  const all = sql.exec<{ type: string; name: string; sql: string | null }>("SELECT type, name, sql FROM sqlite_master").toArray()
  const own = all.filter(({ name, sql }) => sql !== null && !name.startsWith("sqlite_") && !name.startsWith("_cf_")) as Array<{ type: string; name: string; sql: string }>
  // A search index keeps its data in tables that are made along with it.
  const virtual = own.filter(({ sql }) => /^CREATE VIRTUAL/i.test(sql)).map(({ name }) => `${name}_`)
  return {
    tables: own.filter(({ type, name }) => type === "table" && !virtual.some((prefix) => name.startsWith(prefix))).map(({ name, sql: create }) => ({
      name,
      sql: create,
      columns: ["rowid", ...sql.exec<{ name: string }>(`SELECT name FROM pragma_table_info(${`'${name.replaceAll("'", "''")}'`})`).toArray().map((column) => column.name)]
    })),
    indexes: own.filter(({ type }) => type !== "table").map(({ sql }) => sql)
  }
}

const toLine = (table: number, row: ReadonlyArray<Value>) =>
  `${JSON.stringify([table, ...row.map((value) => value instanceof ArrayBuffer ? { base64: Buffer.from(value).toString("base64") } : value)])}\n`

/** The copy as text, about a megabyte at a time. People can change things in between, which `load` allows for. */
function* dump(sql: SqlStorage, secret: string | undefined) {
  const header: Header = { secret, ...describe(sql) }
  yield `${JSON.stringify(header)}\n`
  for (const [index, { name, columns }] of header.tables.entries()) {
    let after = Number.MIN_SAFE_INTEGER
    let text = ""
    do {
      text = ""
      const rows = sql.exec(`SELECT ${columns.map(quote).join(", ")} FROM ${quote(name)} WHERE rowid > ? ORDER BY rowid`, after).raw<Array<Value>>()
      for (const row of rows) {
        text += toLine(index, row)
        after = row[0] as number
        if (text.length >= BATCH) break
      }
      if (text !== "") yield text
    } while (text.length >= BATCH)
  }
}

const upload = async (files: R2Bucket, key: string, stream: ReadableStream<Uint8Array>) => {
  const writer = makePartWriter(files, key, "application/gzip")
  try {
    for await (const chunk of stream) await writer.write(chunk)
    await writer.finish()
  } catch (error) {
    await writer.abort()
    throw error
  }
}

const list = async (files: R2Bucket, folder: string) => (await files.list({ prefix: folder })).objects.sort((a, b) => a.key < b.key ? 1 : -1)
const backups = async (files: R2Bucket, folder: string) => (await list(files, folder)).map(({ key }) => key)
export const backedUpAt = async (files: R2Bucket, folder: string) => (await list(files, folder))[0]?.uploaded.getTime() ?? null

/** Reads a copy back from the bucket, to the end. */
const sizeOf = async (files: R2Bucket, key: string) => {
  const copy = await files.get(key)
  let size = 0
  // Unzipping fails when a byte is wrong or missing.
  if (copy !== null) for await (const chunk of copy.body.pipeThrough(new DecompressionStream("gzip"))) size += chunk.byteLength
  return size
}

/** Makes today's copy, unless there's one, and lets go of all but the newest few. */
export const backUp = async (storage: DurableObjectStorage, files: R2Bucket, folder: string) => {
  const today = `${folder}${new Date().toISOString().slice(0, 10)}.jsonl.gz`
  if ((await backups(files, folder))[0] === today) return
  const lines = dump(storage.sql, await storage.get<string>(INSTALL_SECRET))
  const encoder = new TextEncoder()
  let size = 0
  const text = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      const { done, value } = lines.next()
      if (done === true) controller.close()
      else {
        const chunk = encoder.encode(value)
        size += chunk.byteLength
        controller.enqueue(chunk)
      }
    }
  }, { highWaterMark: 0 })
  await upload(files, today, text.pipeThrough(new CompressionStream("gzip") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>))
  // A copy is only worth having if it can be read, and older ones go only once it can.
  if (await sizeOf(files, today).catch(() => -1) !== size) {
    await files.delete(today)
    throw new Error("The copy in the bucket isn't what was written.")
  }
  const old = (await backups(files, folder)).slice(KEEP)
  if (old.length > 0) await files.delete(old)
}

const LOADING = "loading-backup"

const checkReferences = async (storage: DurableObjectStorage, on: boolean) => {
  // SQLite ignores this while a change is still being written.
  await storage.sync()
  storage.sql.exec(`PRAGMA foreign_keys = ${on ? "ON" : "OFF"}`)
}

/** Fills a database that has nothing in it from the bucket's latest copy, if there is one. Says whether it did. */
export const loadBackup = async (storage: DurableObjectStorage, files: R2Bucket, folder: string) => {
  const { sql } = storage
  const isLoading = await storage.get(LOADING) === true
  if (!isLoading && describe(sql).tables.length > 0) return false
  const [latest] = await backups(files, folder)
  const copy = latest === undefined ? null : await files.get(latest)
  if (copy === null) return false
  // One that stopped halfway starts over.
  if (isLoading) await storage.deleteAll()
  await storage.put(LOADING, true)

  // Rows come in the tables' order, so some arrive before what they point to.
  await checkReferences(storage, false)
  let header: Header | undefined
  let inserts: ReadonlyArray<string> = []
  const read = (line: string) => {
    if (header === undefined) {
      header = JSON.parse(line) as Header
      for (const table of header.tables) sql.exec(table.sql)
      inserts = header.tables.map(({ name, columns }) => `INSERT INTO ${quote(name)} (${columns.map(quote).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`)
      return
    }
    const [table, ...row] = JSON.parse(line) as Line
    sql.exec(inserts[table]!, ...row.map((value) => typeof value === "object" && value !== null ? new Uint8Array(Buffer.from(value.base64, "base64")).buffer : value))
  }
  let rest = ""
  for await (const text of copy.body.pipeThrough(new DecompressionStream("gzip")).pipeThrough(new TextDecoderStream())) {
    const lines = (rest + text).split("\n")
    rest = lines.pop()!
    for (const line of lines) read(line)
  }
  if (header?.secret !== undefined) await storage.put(INSTALL_SECRET, header.secret)
  for (const index of header?.indexes ?? []) sql.exec(index)
  // A row whose owner was deleted while the copy was made.
  for (const { table, rowid } of sql.exec<{ table: string; rowid: number }>("PRAGMA foreign_key_check").toArray()) {
    sql.exec(`DELETE FROM ${quote(table)} WHERE rowid = ?`, rowid)
  }
  await checkReferences(storage, true)
  await storage.delete(LOADING)
  console.log(`Started from the backup ${latest}.`)
  return true
}
