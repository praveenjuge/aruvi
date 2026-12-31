/**
 * Runs an Aruvi of its own with the demo's library in it, for the pictures in the app stores:
 *
 *   node tooling/scripts/sample.ts
 *
 * It starts new each time, on port 4180 or `PORT`, and signs in as the scripts' own account.
 * Its pages are read from their sites, so it needs the internet. Ctrl+C stops it.
 */
import { spawn } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fillLibrary } from "../../apps/demo/sample/library.ts"
import { pageAt, pictureFile } from "../../apps/demo/sample/pages.ts"
import { createAccount, localAdminEmail, localAruvi, localPassword } from "./local.ts"

const root = resolve(import.meta.dirname, "../..")
const port = process.env.PORT ?? "4180"
const origin = `http://localhost:${port}`
const dataDir = mkdtempSync(join(tmpdir(), "aruvi-sample-"))
const wait = (time: number) => new Promise((done) => setTimeout(done, time))

const [command, args, options] = localAruvi(root, { port, dataDir, webDir: "apps/web/dist" })
const server = spawn(command, args, { ...options, stdio: ["ignore", "ignore", "inherit"] })
const stop = () => server.kill()
process.on("SIGINT", stop).on("SIGTERM", stop)
server.on("exit", (code) => {
  rmSync(dataDir, { recursive: true, force: true })
  process.exit(process.exitCode ?? code ?? 0)
})
process.on("uncaughtException", (error) => {
  console.error(error)
  process.exitCode = 1
  stop()
})

for (let tries = 0; !(await fetch(origin).then((response) => response.ok, () => false)); tries++) {
  if (tries === 240) throw new Error(`Aruvi didn't start at ${origin}.`)
  await wait(250)
}
await createAccount(origin, localAdminEmail, localPassword)
const signedIn = await fetch(`${origin}/api/auth/sign-in/email`, {
  method: "POST",
  headers: { origin, "content-type": "application/json" },
  body: JSON.stringify({ email: localAdminEmail, password: localPassword })
})
if (!signedIn.ok) throw new Error(`Couldn't sign in: ${signedIn.status}`)
const cookie = signedIn.headers.getSetCookie().map((line) => line.split(";")[0]).join("; ")

const ask = async (method: string, path: string, body?: unknown): Promise<unknown> => {
  const isForm = body instanceof FormData
  const response = await fetch(`${origin}/api/v1${path}`, {
    method,
    headers: { origin, cookie, ...(isForm || body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: isForm ? body : JSON.stringify(body) })
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`)
  return text === "" ? undefined : JSON.parse(text)
}
/** Waits until every page saved so far was read. */
const settled = async () => {
  for (let tries = 0; tries < 240; tries++) {
    const { items } = await ask("GET", "/items?limit=100") as { items: ReadonlyArray<{ fetchStatus: string }> }
    if (!items.some(({ fetchStatus }) => fetchStatus === "pending")) return
    await wait(500)
  }
}

const ours = async (path: string) => new Uint8Array(await readFile(join(root, "apps/demo/sample/public", path)))

await ask("PATCH", "/me/settings", { snapshots: false })
await fillLibrary({
  welcome: false,
  // The newsletter the demo follows is made up, so no server can read it.
  ask: async (method, path, body) => path === "/feeds" ? undefined : ask(method, path, body),
  // Everything is from today here: only the demo can set its clock back.
  on: settled,
  read: ours
})
await settled()

// Some sites turn servers away. The demo's own copy of the picture stands in for those pages.
type Listed = { readonly id: string; readonly url: string | null; readonly fetchStatus: string; readonly folderId: string | null }
const { items } = await ask("GET", "/items?limit=100") as { items: ReadonlyArray<Listed> }
const missing = items.filter(({ fetchStatus }) => fetchStatus === "failed")
for (const { url, folderId } of missing.toReversed()) {
  const [name, page] = pageAt(url ?? "") ?? []
  if (name === undefined || page?.picture === undefined && !url?.includes("artic.edu")) continue
  const form = new FormData()
  form.set("file", new File([await ours(pictureFile(name))], `${name}.webp`, { type: "image/webp" }))
  form.set("title", page!.title)
  if (folderId !== null) form.set("folderId", folderId)
  form.set("tags", page!.tags.join(","))
  await ask("POST", "/items/files", form)
}
if (missing.length > 0) await ask("POST", "/items/trash", { ids: missing.map(({ id }) => id) })
console.log(`The sample library is at ${origin}.`)
