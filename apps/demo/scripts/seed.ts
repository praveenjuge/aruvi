import { readFile } from "node:fs/promises"
import { basename, join } from "node:path"
import type { Actor } from "@aruvi/api/domain/User"
import { fillLibrary } from "../sample/library.ts"
import { pageFile } from "../sample/pages.ts"
import { openLibrary, type Saved } from "../src/Library.ts"
import { makeWeb } from "../src/Web.ts"

const DAY = 86_400_000
const ours = (path: string) => join(process.cwd(), "sample/public", path)

/**
 * Makes the sample library once, at build time, so a visitor's browser only
 * opens it. It goes through the real API with the clock set back, so each
 * change is in the activity log with its own date, and can be undone.
 */
export const seedLibrary = async ({ welcome }: { readonly welcome: boolean }): Promise<Saved & { readonly files: ReadonlyMap<string, Uint8Array> }> => {
  const files = new Map<string, Uint8Array>()
  const realNow = Date.now
  const realFetch = globalThis.fetch
  const realSetTimeout = globalThis.setTimeout
  const at = realNow()
  let clock = at
  const web = makeWeb((name) => readFile(ours(pageFile(name)), "utf8"))
  globalThis.fetch = (input, init) => web(new URL(new Request(input, init).url))
  // Background work pauses between requests to spare other servers. There are none here.
  globalThis.setTimeout = ((run: () => void, wait?: number) => realSetTimeout(run, (wait ?? 0) / 50)) as typeof setTimeout
  let set = realNow()
  Date.now = () => Math.min(at, clock + realNow() - set)
  try {
    const library = await openLibrary({ keepFile: (key, bytes) => files.set(basename(key), bytes) })
    const ask = async (method: string, path: string, body: unknown, actor?: Actor) => {
      const response = await library.handle(
        new Request(`http://localhost/api/v1${path}`, { method, ...body instanceof FormData ? { body } : { body: JSON.stringify(body), headers: { "content-type": "application/json" } } }),
        actor
      )
      const text = await response.text()
      if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`)
      return text === "" ? undefined : JSON.parse(text) as unknown
    }
    const on = async (daysAgo: number) => {
      await library.work()
      clock = at - daysAgo * DAY
      set = realNow()
    }
    await ask("PATCH", "/me/settings", { snapshots: false })
    await fillLibrary({ welcome, ask, on, read: async (path) => new Uint8Array(await readFile(ours(path))) })
    await library.work()
    return { bytes: library.save(), at, files }
  } finally {
    Date.now = realNow
    globalThis.fetch = realFetch
    globalThis.setTimeout = realSetTimeout
  }
}
