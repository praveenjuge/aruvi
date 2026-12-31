import { describe, expect, it } from "vitest"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { FREE_PLAN } from "../../../packages/core/src/ops/Hosting.ts"

/** What `pnpm unused` can't see: leftovers inside objects, comments and settings. */
const root = join(import.meta.dirname, "../../..")
const files = (...patterns: ReadonlyArray<string>) =>
  execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "--", ...patterns], { cwd: root, encoding: "utf8" })
    .trim().split("\n").filter((file) => existsSync(join(root, file)))
const read = (file: string) => readFileSync(join(root, file), "utf8")
const code = (...patterns: ReadonlyArray<string>) => files(...patterns).map(read).join("\n")

describe("nothing is left behind", () => {
  it.each(["web", "extension"])("every text of the %s app is shown somewhere", (app) => {
    const source = code(`apps/${app}/src/*.ts`, `apps/${app}/scripts/*.ts`, `apps/${app}/*.ts`, `:!apps/${app}/src/strings.ts`, `:!apps/${app}/src/locales`)
    const used = new Set(source.match(/\w+/g))
    const keys = Array.from(read(`apps/${app}/src/strings.ts`).matchAll(/^ +(\w+):/gm), ([, key]) => key!)
    expect(keys.length).toBeGreaterThan(20)
    expect(keys.filter((key) => !used.has(key))).toEqual([])
  })

  it("every icon of the web app is shown somewhere", () => {
    const own = "apps/web/src/components/Icons.ts"
    const used = new Set(code("apps/web/src/*.ts", `:!${own}`).match(/\w+/g))
    const icons = Array.from(/const icons = \{([^}]*)\}/.exec(read(own))![1]!.matchAll(/(\w+)(?=:|,|\s*$)/gm), ([, name]) => name!)
      .filter((name) => /^[a-z]/.test(name))
    expect(icons.length).toBeGreaterThan(20)
    expect(icons.filter((name) => !used.has(name))).toEqual([])
  })

  it("every file that notes and comments name is there", () => {
    const missing = files("*.md", "*.ts", "*.yml", "*.jsonc", ":!CHANGELOG.md", ":!.claude", ":!packages/core/test/fixtures").flatMap((file) =>
      Array.from(read(file).matchAll(/`((?:apps|packages|tooling|skills)\/[\w./-]+\.\w+)`/g), ([, path]) => path!)
        .filter((path) => !existsSync(join(root, path)))
        .map((path) => `${file} names ${path}`))
    expect(missing).toEqual([])
  })

  it("every link in the docs leads to a page and a heading", () => {
    const docs = files("apps/docs/content/*.mdx")
    const slug = (heading: string) => heading.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s/g, "-")
    const pages = new Map(docs.map((file) => [
      basename(file, ".mdx").replace(/^\d+-|^index$/, ""),
      new Set(Array.from(read(file).matchAll(/^#+ (.+)$/gm), ([, heading]) => slug(heading!)))
    ]))
    const landing = files("apps/docs/pages/*.astro")
    expect(landing.length).toBeGreaterThan(0)
    pages.set("", new Set())
    // Not a page of the docs, but its build adds the demo beside them.
    if (read("apps/docs/package.json").includes("demo/scripts/build.ts --into dist")) pages.set("demo", new Set())
    const moved = Array.from(read("apps/docs/blume.config.ts").matchAll(/from: "\/([\w-]+)", to: "\/([\w-]+)(?:#([\w-]+))?"/g))
    expect(moved.filter(([, , page, heading]) => !pages.has(page!) || (heading !== undefined && !pages.get(page!)!.has(heading))).map(([to]) => to)).toEqual([])
    for (const [, from] of moved) pages.set(from!, new Set())
    const lost = [...docs, ...landing, "README.md", "SECURITY.md", ...files(".github/ISSUE_TEMPLATE/*.yml", "apps/*/src/*.ts", "apps/e2e/tests/*.ts")].flatMap((file) =>
      Array.from(read(file).matchAll(/(?:\]\(|href="|url: |"(?=https:))(?:https:\/\/aruvi\.praveenjuge\.com)?(\/[\w-]*|(?=#))(?:#([\w-]+))?(?:[")]|$)/gm))
        .filter(([, page, heading]) => {
          const headings = pages.get(page === "" ? basename(file, ".mdx").replace(/^\d+-/, "") : page!.slice(1))
          return headings === undefined || (heading !== undefined && !headings.has(heading))
        })
        .map(([link]) => `${file} links to ${link}`))
    expect(lost).toEqual([])
  })

  it("every page of the docs has an icon of its own and a group in the menu", () => {
    const docs = files("apps/docs/content/*.mdx").filter((file) => basename(file) !== "index.mdx")
    const icons = docs.map((file) => /^---\n[^]*?^ {2}icon: ([\w-]+)$[^]*?^---$/m.exec(read(file))?.[1])
    expect(docs.filter((_, at) => icons[at] === undefined || icons.indexOf(icons[at]) !== at)).toEqual([])
    expect(docs.filter((file) => !existsSync(join(root, dirname(file), "meta.ts")))).toEqual([])
  })

  it("names places in the app one way, as Settings › System", () => {
    expect(files("*.md", "*.mdx", "*.ts", ":!CHANGELOG.md", ":!packages/core/test/fixtures").filter((file) => /\bSettings(?:\*\*)? ?(?:→|>|->) ?[A-Z]/.test(read(file)))).toEqual([])
    // Cloudflare's dashboard has the last one.
    const pages = [...Array.from(/sections: \{([^}]*)\}/.exec(read("apps/web/src/strings.ts"))![1]!.matchAll(/"([^"]+)"/g), ([, name]) => name!), "Runtime variables and secrets"]
    const wrong = files("*.md", "*.mdx", "*.ts", ".github/ISSUE_TEMPLATE/*.yml", ":!CHANGELOG.md", ":!tooling/scripts/test").flatMap((file) =>
      Array.from(read(file).matchAll(/Settings › ([^*\n]+)/g), ([, rest]) => rest!)
        .filter((rest) => !pages.some((page) => rest.startsWith(page)))
        .map((rest) => `${file} names Settings › ${rest}`))
    expect(wrong).toEqual([])
  })

  it("the docs promise what the app counts on from the free plan", () => {
    const promised = (what: string) => new RegExp(`^\\| ${what} \\| ([^|]+?) \\|$`, "m").exec(read("apps/docs/content/(set-up)/01-install.mdx"))?.[1]
    expect(promised("Database")).toBe(`${FREE_PLAN.database / 1e9} GB`)
    expect(promised("Images, PDFs and snapshots")).toBe(`${FREE_PLAN.files / 1e9} GB`)
    expect(promised("Changes written")).toMatch(new RegExp(`^${FREE_PLAN.writesADay.toLocaleString("en")} rows a day`))
  })

  it("signing in goes by email alone, with no setup password, personal links, codes from an app or people added by hand", () => {
    const old = /SETUP_PASSWORD|setup.?password|personal.?link|invit(?:e|ation)s?.?link|add.?person|open.?signup|signup.?open|createLink|newLink|two.?factor|two.?step|totp|authenticator|accountLimit/i
    const named = files(":!CHANGELOG.md", ":!tooling/scripts/test/leftovers.test.ts", ":!*.webp", ":!*.png", ":!*.woff2", ":!*.jar", ":!packages/core/test/fixtures", ":!pnpm-lock.yaml")
      .filter((file) => old.test(file) || old.test(read(file)))
    expect(named).toEqual([])
  })

  it("every ARUVI_ setting that's given is read", () => {
    const reads = new Set(Array.from(code("*.ts", "*.kts", ":!*.test.ts").matchAll(/(?:\benv(?:\.|\[")|getenv\(|upload\()"?(ARUVI_\w+)/g), ([, name]) => name!))
    const given = new Set(code("*.ts", "*.md", "*.mdx", "*.json", "*.jsonc", "*.yml", "*.yaml", ":!CHANGELOG.md").match(/\bARUVI_[A-Z_]+[A-Z]\b/g))
    expect([...given].filter((name) => !reads.has(name))).toEqual([])
  })
})

describe("our workflows run only code we chose", () => {
  const steps = code(".github/*.yml")
  const actions = Array.from(steps.matchAll(/uses: (\S+)/g), ([, action]) => action!).filter((action) => !action.startsWith("./"))

  it("pins every action to a commit, since a tag can be moved to other code", () => {
    expect(actions.length).toBeGreaterThan(5)
    expect(actions.filter((action) => !/@[0-9a-f]{40}$/.test(action))).toEqual([])
  })

  it("uses each action at one commit, so one that doesn't work fails on every push, not first in a release", () => {
    const names = [...new Set(actions)].map((action) => action.split("@")[0]!)
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([])
  })
})
