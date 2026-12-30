import type { Database, SqlValue } from "@sqlite.org/sqlite-wasm"

type Exec = DurableObjectStorage["sql"]["exec"]

const LONGEST_WAIT = 2 ** 31 - 1

/** What a library needs of a Durable Object's storage, over SQLite in memory. `onAlarm` runs when it asks to be woken. */
export const makeStorage = (db: Database, onAlarm: () => void) => {
  const kept = new Map<string, unknown>()
  let depth = 0
  let alarm: { readonly at: number; readonly timer: ReturnType<typeof setTimeout> } | undefined

  const exec = (query: string, ...values: ReadonlyArray<unknown>) => {
    const rows: Array<Array<SqlValue>> = []
    const columnNames: Array<string> = []
    const bind = values.map((value) => value instanceof ArrayBuffer ? new Uint8Array(value) : typeof value === "boolean" ? Number(value) : value) as Array<SqlValue>
    db.exec({ sql: query, rowMode: "array", resultRows: rows, columnNames, ...(bind.length === 0 ? {} : { bind }) })
    // Cloudflare gives blobs as buffers.
    const read = rows.map((row) => row.map((value) => value instanceof Uint8Array ? value.slice().buffer : value))
    const objects = () => read.map((row) => Object.fromEntries(columnNames.map((name, n) => [name, row[n]])))
    return {
      columnNames,
      rowsRead: 0,
      rowsWritten: 0,
      raw: () => read[Symbol.iterator](),
      toArray: objects,
      one: () => objects()[0],
      [Symbol.iterator]: () => objects()[Symbol.iterator]()
    }
  }

  const transaction = async <A>(run: (transaction: { rollback: () => void }) => Promise<A>) => {
    const name = `t${depth++}`
    let undo = false
    db.exec(`SAVEPOINT ${name}`)
    try {
      return await run({ rollback: () => void (undo = true) })
    } catch (error) {
      undo = true
      throw error
    } finally {
      if (undo) db.exec(`ROLLBACK TO ${name}`)
      db.exec(`RELEASE ${name}`)
      depth--
    }
  }

  const deleteAlarm = async () => {
    clearTimeout(alarm?.timer)
    alarm = undefined
  }

  return {
    sql: {
      exec: exec as unknown as Exec,
      get databaseSize() {
        return db.selectValue("SELECT page_count * page_size FROM pragma_page_count, pragma_page_size") as number
      }
    },
    transaction,
    get: async (key: string) => kept.get(key),
    put: async (key: string, value: unknown) => void kept.set(key, value),
    delete: async (key: string) => kept.delete(key),
    getAlarm: async () => alarm?.at ?? null,
    setAlarm: async (time: number | Date) => {
      await deleteAlarm()
      const at = Number(time)
      const timer = setTimeout(() => {
        alarm = undefined
        onAlarm()
      }, Math.min(Math.max(at - Date.now(), 0), LONGEST_WAIT))
      alarm = { at, timer }
    },
    deleteAlarm
  } as unknown as DurableObjectStorage
}
