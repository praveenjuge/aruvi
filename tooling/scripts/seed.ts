/**
 * Makes a local dev account and fills its library, so a fresh `pnpm dev`
 * has something to look at. Run it while the dev server is up:
 *
 *   pnpm seed
 *
 * The first run makes the admin's account, through the link Aruvi emails, and
 * writes its email and password to `.dev-account`, which git ignores.
 * Later runs sign in with that file and only add the sample library to an
 * empty one, so running it twice is safe. `ARUVI_URL` points it elsewhere.
 */
import * as NodeFs from "node:fs"
import * as NodePath from "node:path"
import { createAccount, localAdminEmail, localPassword } from "./local.ts"

const root = NodePath.resolve(import.meta.dirname, "../..")
const accountFile = NodePath.join(root, ".dev-account")
const origin = (process.env.ARUVI_URL ?? `http://localhost:${process.env.PORT ?? "4100"}`).replace(/\/$/, "")

const readAccount = () => {
  if (!NodeFs.existsSync(accountFile)) return null
  const lines = new Map(
    NodeFs.readFileSync(accountFile, "utf8").split("\n").filter((line) => line.includes("=")).map((line) => {
      const at = line.indexOf("=")
      return [line.slice(0, at).trim(), line.slice(at + 1).trim()] as const
    })
  )
  const email = lines.get("email")
  const password = lines.get("password")
  return email && password ? { email, password } : null
}

const saved = readAccount()
const account = saved ?? { email: localAdminEmail, password: localPassword }

const jar = new Map<string, string>()
const call = async <T = unknown>(path: string, init: { method?: string; body?: unknown } = {}) => {
  const headers = new Headers({ origin })
  if (jar.size > 0) headers.set("cookie", [...jar].map(([name, value]) => `${name}=${value}`).join("; "))
  if (init.body !== undefined) headers.set("content-type", "application/json")
  const response = await fetch(origin + path, {
    method: init.method ?? "GET",
    headers,
    redirect: "manual",
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) })
  })
  for (const header of response.headers.getSetCookie()) {
    const [pair] = header.split(";")
    const at = pair!.indexOf("=")
    const value = pair!.slice(at + 1)
    if (value !== "") jar.set(pair!.slice(0, at).trim(), value)
  }
  const text = await response.text()
  return { status: response.status, body: (text === "" ? undefined : JSON.parse(text)) as T }
}

const ok = async <T>(what: string, path: string, init: { method?: string; body?: unknown } = {}) => {
  const response = await call<T>(path, init)
  if (response.status >= 300) throw new Error(`${what} failed: ${response.status} ${JSON.stringify(response.body)}`)
  return response.body
}

try {
  await fetch(origin)
} catch {
  console.error(`Aruvi isn't running at ${origin}. Start it with \`pnpm dev\` first.`)
  process.exit(1)
}

if (saved === null) {
  try {
    await createAccount(origin, account.email, account.password)
  } catch (error) {
    console.error(`Couldn't make ${account.email}: ${String(error)}`)
    console.error("If this Aruvi already has an account, put its email and password in .dev-account and run this again.")
    process.exit(1)
  }
  NodeFs.writeFileSync(accountFile, `# The local dev account from \`pnpm seed\`. Git ignores this file.\nemail=${account.email}\npassword=${account.password}\n`, { mode: 0o600 })
  console.log(`Made ${account.email} and saved its password to .dev-account`)
}
await ok("Signing in", "/api/auth/sign-in/email", { method: "POST", body: { email: account.email, password: account.password } })
console.log(`Signed in as ${account.email}`)

const session = await ok<{ user?: { role?: string } }>("Reading the session", "/api/v1/session")
if (session.user?.role !== "admin") console.log("Note: this account isn't the admin, since Aruvi has another one.")

const folders = await ok<ReadonlyArray<unknown>>("Listing folders", "/api/v1/folders")
const items = await ok<{ items: ReadonlyArray<unknown> }>("Listing items", "/api/v1/items")
if (folders.length > 0 || items.items.length > 0) {
  console.log("The library already has things in it, so nothing was added.")
  process.exit(0)
}

type SavedFolder = { folder: { id: string } }
const folder = async (name: string, extra: { parentId?: string; query?: string } = {}) =>
  (await ok<SavedFolder>(`Making ${name}`, "/api/v1/folders", { method: "POST", body: { name, ...extra } })).folder.id

const reading = await folder("Reading")
const design = await folder("Design")
const recipes = await folder("Recipes")
const trips = await folder("Trips")
await folder("Japan", { parentId: trips })
await folder("Design ideas", { query: "tag:design" })

const links: ReadonlyArray<{ url: string; title: string; tags: Array<string>; folderId?: string }> = [
  { url: "https://www.paulgraham.com/greatwork.html", title: "How to Do Great Work", tags: ["essays"], folderId: reading },
  { url: "https://www.inkandswitch.com/local-first/", title: "Local-first software", tags: ["essays", "software"], folderId: reading },
  { url: "https://refactoringui.com/", title: "Refactoring UI", tags: ["design"], folderId: design },
  { url: "https://developer.apple.com/design/human-interface-guidelines/", title: "Human Interface Guidelines", tags: ["design", "reference"], folderId: design },
  { url: "https://vite.dev/guide/", title: "Vite guide", tags: ["reference", "software"] },
  { url: "https://effect.website/docs", title: "Effect docs", tags: ["reference", "software"] }
]
for (const link of links) {
  const { item } = await ok<{ item: { id: string } }>(`Saving ${link.url}`, "/api/v1/items/links", { method: "POST", body: link })
  // The phone apps' tests read it offline and look for it on the home screen.
  if (link.title === "Effect docs") await ok("Adding to Read later", "/api/v1/items/bulk", { method: "POST", body: { ids: [item.id], readLater: true } })
}

const notes: ReadonlyArray<{ title: string; note: string; tags: Array<string>; folderId?: string }> = [
  {
    title: "Weeknight dal",
    note: "## Dal\n\n- 1 cup toor dal, rinsed\n- 1 tomato, 1 onion\n- Turmeric, cumin, mustard seeds, curry leaves\n\nPressure cook the dal with turmeric for 3 whistles. Temper the spices in ghee and pour over.",
    tags: ["cooking"],
    folderId: recipes
  },
  {
    title: "Kyoto plan",
    note: "Day 1: Fushimi Inari early, then Tofuku-ji.\n\nDay 2: Arashiyama bamboo grove, Okochi Sanso villa.\n\nDay 3: Philosopher's Path and Ginkaku-ji.",
    tags: ["travel"],
    folderId: trips
  },
  {
    title: "Colors to try",
    note: "Warm grays with one strong accent. Keep the accent for the thing you want clicked.",
    tags: ["design"]
  },
  { title: "Gift ideas", note: "- A good fountain pen\n- Film camera\n- That pottery class", tags: [] }
]
for (const note of notes) await ok(`Saving ${note.title}`, "/api/v1/items/notes", { method: "POST", body: note })

console.log(`Added 6 folders, ${links.length} links and ${notes.length} notes. Sign in at ${origin} with the details in .dev-account`)
