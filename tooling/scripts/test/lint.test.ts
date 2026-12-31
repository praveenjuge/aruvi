import { afterAll, beforeAll, expect, it } from "vitest"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const root = join(import.meta.dirname, "../../..")
const scratch = mkdtempSync(join(tmpdir(), "aruvi-lint-"))

/** Code that broke Aruvi once, or would break it the same way, beside what's written instead. */
const cases = {
  "outside-text-can-be-broken": {
    at: "packages/core/src",
    wrong: ["export const name = (path: string) => decodeURIComponent(path)", "export const title = (url: URL) => decodeURI(url.pathname)", "export const host = (href: string) => new URL(href).host", "export const hosts = (all: Array<string>) => { try { return all.map((one) => new URL(one)) } catch { return [] } }"],
    right: ["export const host = (href: string) => URL.parse(href)?.host", "export const path = (request: Request) => new URL(request.url).pathname", "export const safe = (href: string) => { try { return new URL(href) } catch { return null } }"]
  },
  "no-restricted-imports": {
    at: "packages/core/src",
    wrong: ["import { parseHTML } from \"linkedom\"\nexport const page = (html: string) => parseHTML(html)"],
    right: ["import { DOMParser } from \"linkedom\"\nexport const feed = new DOMParser()"]
  },
  "fits-sqlite-on-cloudflare": {
    at: "packages/core/src",
    wrong: ["export const of = (sql: any, ids: Array<string>) => sql`SELECT 1 FROM items WHERE ${sql.in(\"id\", ids)}`", "export const on = (sql: any, site: string) => sql`SELECT 1 FROM items WHERE url_key LIKE ${`${site}/%`}`", "export const begin = (sql: any) => sql`BEGIN`", "export const commit = (db: any) => db.exec(\"COMMIT\")"],
    right: ["export const on = (sql: any, site: string) => sql`SELECT 1 FROM items WHERE substr(url_key, 1, 9) = ${site}`", "export const names = (sql: any) => sql`SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite%'`"]
  },
  "say-who-asks": {
    at: "tooling/scripts",
    wrong: ["export const zip = (version: string) => fetch(`https://github.com/praveenjuge/aruvi/releases/download/v${version}/a.zip`)", "export const releases = () => fetch(\"https://api.github.com/repos/praveenjuge/aruvi/releases\", { headers: { \"user-agent\": \"Aruvi\" } })"],
    right: ["export const zip = () => fetch(\"https://github.com/a.zip\", { headers: { \"user-agent\": \"Aruvi\" } })", "export const own = (origin: string) => fetch(`${origin}/health`)"]
  },
  "wait-for-what-you-expect": {
    at: "apps/worker/test",
    wrong: ["export const wait = async () => { await new Promise((resolve) => setTimeout(resolve, 500)) }", "export const next = (state: any) => state.storage.getAlarm()"],
    right: ["export const look = async (ready: () => boolean) => { while (!ready()) await new Promise((resolve) => setTimeout(resolve, 5)) }", "export const next = (vi: any, state: any) => vi.waitFor(async () => { if (await state.storage.getAlarm() === null) throw new Error() })"]
  }
} as const

let found: ReadonlyArray<string>
beforeAll(() => {
  for (const [rule, { at, wrong, right }] of Object.entries(cases)) {
    mkdirSync(join(scratch, at), { recursive: true })
    for (const [kind, all] of Object.entries({ wrong, right })) all.forEach((code, n) => writeFileSync(join(scratch, at, `${rule}.${kind}-${n}.ts`), `${code}\n`))
  }
  const config = JSON.parse(readFileSync(join(root, ".oxlintrc.json"), "utf8")) as { readonly jsPlugins: ReadonlyArray<string> }
  writeFileSync(join(scratch, ".oxlintrc.json"), JSON.stringify({ ...config, extends: [], ignorePatterns: [], jsPlugins: config.jsPlugins.map((plugin) => join(root, plugin)) }))
  const said = execFileSync("sh", ["-c", `"${join(root, "node_modules/.bin/oxlint")}" --format unix . || true`], { cwd: scratch, encoding: "utf8" })
  found = [...new Set(Array.from(said.matchAll(/([\w-]+)\.(wrong|right)-(\d+)\.ts:.*\((?:\S+[/(])?([\w-]+)\)/g), ([, rule, kind, n, by]) => rule === by ? `${rule} ${kind} ${n}` : "")).values()].filter((one) => one !== "")
})
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

it.each(Object.entries(cases))("%s", (rule, { wrong }) => {
  expect(found.filter((one) => one.startsWith(`${rule} `)).toSorted()).toEqual(wrong.map((_, n) => `${rule} wrong ${n}`))
})
