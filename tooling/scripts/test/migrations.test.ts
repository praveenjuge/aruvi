import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const root = join(import.meta.dirname, "../../..")
const migrations = "packages/core/src/migrations"
const read = (name: string) => readFileSync(join(root, migrations, `${name}.ts`), "utf8")

/** What a migration does, without its comments and spacing: every statement between backticks in its `const`. */
const statements = (file: string, name: string) => {
  const body = new RegExp(`^(?:export )?const ${name} = [^]*?^[}\\]]`, "m").exec(read(file))![0]
  return Array.from(body.matchAll(/`([^`]*)`/g), ([, sql]) => sql!.replace(/--.*$/gm, "").replace(/\s+/g, " ").trim()).join(";\n")
}

/**
 * Every migration, and what it did when it was released. A database that has
 * run one never runs it again, so a change to it only reaches new people. When
 * this fails, add a new migration instead. Change a line here only while its
 * migration isn't in a release yet.
 */
const released: Record<string, readonly [file: string, name: string, hash: string]> = {
  "accounts 0001_auth": ["auth", "statements", "fc289796209618c2"],
  "accounts 0002_accounts": ["accounts", "accounts", "b3beee9a9a100887"],
  "library 0001_library": ["library", "library", "dd8dd2d9aca89283"]
}

describe("migrations", () => {
  it("every one is listed here, and still does what it did", () => {
    const all = ["accounts", "library"].flatMap((database) =>
      Array.from(read(database).matchAll(/^ {2}"(\d{4}_\w+)":/gm), ([, id]) => `${database} ${id}`))
    expect(Object.keys(released).sort()).toEqual(all.sort())
    const now = Object.entries(released).map(([id, [file, name]]) => [id, createHash("sha256").update(statements(file, name)).digest("hex").slice(0, 16)])
    expect(Object.fromEntries(now)).toEqual(Object.fromEntries(Object.entries(released).map(([id, [, , hash]]) => [id, hash])))
  })

  it("a library has no column that says whose it is, because all of it is one person's", () => {
    expect(statements("library", "library")).not.toMatch(/\buser_id\b/)
  })

  it("something reads every column", () => {
    const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "--", "packages/core/src/*.ts", "apps/worker/src/*.ts", `:!${migrations}`], { cwd: root, encoding: "utf8" })
    const source = files.trim().split("\n").map((file) => readFileSync(join(root, file), "utf8")).join("\n")
      // What only writes a column: lists to insert, objects to insert or update from, and `SET`.
      .replace(/INSERT (?:OR \w+ )?INTO \w+ \([^)]*\)/g, "")
      .replace(/^\s*\w+: .*,?$/gm, (line) => /Schema|sql/.test(line) ? line : line.replace(/^\s*\w+:/, ""))
      .replace(/(\bSET\b|,)\s*\w+ = (?=\$\{|NULL|excluded)/g, "$1 ")
    const used = new Set(source.match(/\w+/g))
    const columns = ["accounts", "library"].flatMap((name) =>
      Array.from(statements(name, name).matchAll(/CREATE TABLE (\w+) \(([^]*?)\)(?=;|$)/g)).flatMap(([, table, body]) =>
        Array.from(body!.matchAll(/(?:^|, )\s*([a-z]\w*) (?:TEXT|INTEGER|BLOB)/g), ([, column]) => `${table}.${column}`)))
    expect(columns.length).toBeGreaterThan(80)
    expect(columns.filter((column) => !used.has(column.split(".")[1]!))).toEqual([])
  })
})
