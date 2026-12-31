import sqlite3InitModule from "@sqlite.org/sqlite-wasm"
import type { Actor, User } from "@aruvi/api/domain/User"
import type { Terms } from "@aruvi/core/Terms"
import { startLibrary } from "../../worker/src/Library.ts"
import { VISIT, writeVisit } from "../../worker/src/Visit.ts"
import { answerAi } from "./Ai.ts"
import { makeStorage } from "./Storage.ts"

export const you: User = { id: "demo", email: "you@example.com", role: "admin" }
export const thePerson: Actor = { _tag: "Person", source: "web" }

const terms: Terms = {
  paid: true,
  // Search by meaning needs a model, so search here is by words.
  ai: { summaries: true, tags: true, captions: false, embeddings: false },
  aiPausedUntil: null,
  aiLimit: null,
  filesLimit: null,
  day: 0,
  rowsUpTo: Number.MAX_SAFE_INTEGER
}

/** Pictures come with the demo, at the address the build gives them, so nothing here needs to be read back. */
const makeFiles = (keep: KeepFile) => ({
  put: async (key: string, bytes: Uint8Array) => keep(key, bytes.slice()),
  get: async () => null,
  head: async () => null,
  delete: async () => undefined,
  list: async () => ({ objects: [], truncated: false }),
  createMultipartUpload: async () => ({ uploadPart: async () => ({}), complete: async () => null, abort: async () => undefined })
}) as unknown as R2Bucket

type KeepFile = (key: string, bytes: Uint8Array) => void

export interface Saved {
  readonly bytes: Uint8Array
  readonly at: number
}

/**
 * The server's own library, with its database in memory. `saved` is one that
 * was made earlier: its times move along, so what was saved yesterday then
 * was saved yesterday now.
 */
export const openLibrary = async ({ saved, ringTabs = () => undefined, keepFile = () => undefined }: { readonly saved?: Saved; readonly keepFile?: KeepFile; readonly ringTabs?: (message: string) => void } = {}) => {
  const sqlite = await sqlite3InitModule()
  const db = new sqlite.oo1.DB(":memory:")
  if (saved !== undefined) {
    const { capi, wasm } = sqlite
    const at = wasm.allocFromTypedArray(saved.bytes)
    db.checkRc(capi.sqlite3_deserialize(
      db.pointer!,
      "main",
      at,
      saved.bytes.byteLength,
      saved.bytes.byteLength,
      capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE
    ))
    const late = Date.now() - saved.at
    const times = db.selectObjects(
      "SELECT t.name AS tab, c.name AS col FROM sqlite_schema t JOIN pragma_table_info(t.name) c WHERE t.type = 'table' AND t.sql NOT LIKE '%VIRTUAL%' AND c.type = 'INTEGER' AND c.name LIKE '%\\_at' ESCAPE '\\'"
    )
    db.transaction(() => {
      for (const { tab, col } of times as Array<{ tab: string; col: string }>) db.exec({ sql: `UPDATE "${tab}" SET "${col}" = "${col}" + ? WHERE "${col}" IS NOT NULL`, bind: [late] })
    })
  }

  let working: Promise<void> = Promise.resolve()
  const work = () =>
    working = working.then(async () => {
      library.newTurn()
      await library.work()
    }).catch((error: unknown) => console.error("The demo's background work stopped.", error))
  const library = await startLibrary({
    owner: you.id,
    storage: makeStorage(db, () => void work()),
    files: makeFiles(keepFile),
    ai: { run: async (_model, input) => answerAi(input) },
    checkIn: async () => terms,
    ringTabs: async (message) => ringTabs(message)
  })
  void library.agree(terms, Date.now())
  const site = library.siteAt(globalThis.location?.origin ?? "http://localhost")

  return {
    handle: async (request: Request, actor: Actor = thePerson) => {
      const visit = new Request(request)
      visit.headers.set(VISIT, writeVisit({ library: you.id, visitor: { user: you, actor, cookie: false }, terms, at: Date.now() }))
      library.newTurn()
      const response = await site.handler(visit)
      if (request.method !== "GET") void library.finishLater()
      return response
    },
    work,
    save: () => sqlite.capi.sqlite3_js_db_export(db.pointer!)
  }
}
