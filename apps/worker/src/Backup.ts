import { INSTALL_SECRET } from "@aruvi/core/platform/Cloudflare"

/**
 * A daily copy of the whole database in the bucket, for when the database
 * itself is lost, such as by deleting the Worker. A new Aruvi given the same
 * bucket starts from the latest one. For anything smaller there's Cloudflare's
 * own history, which going back in time uses.
 *
 * A copy is gzipped lines of JSON. The first says how to make each table, and
 * the rest are rows. It holds everything, sign-ins included, like the bucket's
 * other files it's readable only from the owner's Cloudflare account.
 */
const FOLDER = "aruvi/backups/"
const KEEP = 7
/** R2 takes a large file in parts of at least 5 MB, all but the last of one size. */
const PART = 5 * 1024 * 1024
/** Text read before it's passed on, so a large library never fills the memory. */
const BATCH = 1024 * 1024

type Value = string | number | null | ArrayBuffer
interface Table {
  readonly name: string
  readonly sql: string
  readonly columns: ReadonlyArray<string>
}
interface Header {
  /** Without it nobody with two-step sign-in could get back in. */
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
  const buffer = new Uint8Array(PART)
  let size = 0
  let whole: R2MultipartUpload | undefined
  const parts: Array<R2UploadedPart> = []
  const send = async () => {
    whole ??= await files.createMultipartUpload(key)
    parts.push(await whole.uploadPart(parts.length + 1, buffer.slice(0, size)))
    size = 0
  }
  try {
    for await (let chunk of stream) {
      while (chunk.byteLength > 0) {
        const taken = chunk.subarray(0, PART - size)
        buffer.set(taken, size)
        size += taken.byteLength
        chunk = chunk.subarray(taken.byteLength)
        if (size === PART) await send()
      }
    }
    if (whole === undefined) {
      await files.put(key, buffer.slice(0, size))
      return
    }
    if (size > 0) await send()
    await whole.complete(parts)
  } catch (error) {
    await whole?.abort()
    throw error
  }
}

const backups = async (files: R2Bucket) => (await files.list({ prefix: FOLDER })).objects.map(({ key }) => key).sort().reverse()

/** Makes today's copy, unless there's one, and lets go of all but the newest few. */
export const backUp = async (storage: DurableObjectStorage, files: R2Bucket) => {
  const today = `${FOLDER}${new Date().toISOString().slice(0, 10)}.jsonl.gz`
  if ((await backups(files))[0] === today) return
  const lines = dump(storage.sql, await storage.get<string>(INSTALL_SECRET))
  const encoder = new TextEncoder()
  const text = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      const { done, value } = lines.next()
      if (done === true) controller.close()
      else controller.enqueue(encoder.encode(value))
    }
  }, { highWaterMark: 0 })
  await upload(files, today, text.pipeThrough(new CompressionStream("gzip") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>))
  for (const old of (await backups(files)).slice(KEEP)) await files.delete(old)
}

const LOADING = "loading-backup"

const checkReferences = async (storage: DurableObjectStorage, on: boolean) => {
  // SQLite ignores this while a change is still being written.
  await storage.sync()
  storage.sql.exec(`PRAGMA foreign_keys = ${on ? "ON" : "OFF"}`)
}

/** Fills a database that has nothing in it from the bucket's latest copy, if there is one. */
export const loadBackup = async (storage: DurableObjectStorage, files: R2Bucket) => {
  const { sql } = storage
  const isLoading = await storage.get(LOADING) === true
  if (!isLoading && describe(sql).tables.length > 0) return
  const [latest] = await backups(files)
  const copy = latest === undefined ? null : await files.get(latest)
  if (copy === null) return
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
}
