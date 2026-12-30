import { describe, expect, it } from "vitest"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

const root = join(import.meta.dirname, "../../..")
const files = (...patterns: ReadonlyArray<string>) =>
  execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "--", ...patterns], { cwd: root, encoding: "utf8" })
    .trim().split("\n").filter((file) => existsSync(join(root, file)))
const read = (file: string) => readFileSync(join(root, file), "utf8")
const imports = (file: string) => Array.from(read(file).matchAll(/(?:\bfrom |\bimport\(|^import )"([^"]+)"/gm), ([, path]) => path!)
const lines = (file: string, wrong: RegExp) =>
  read(file).split("\n").flatMap((line, index) => wrong.test(line) ? [`${file}:${index + 1} ${line.trim()}`] : [])

describe("each package stays on its side", () => {
  it("the apps people run and packages/api never import the server's code: go through packages/api", () => {
    const wrong = files("apps/cli/src/*.ts", "apps/web/src/*.ts", "apps/extension/src/*.ts", "packages/api/src/*.ts").flatMap((file) =>
      imports(file).filter((path) => /@aruvi\/core|packages\/core|apps\/worker|\/worker\/src/.test(path)).map((path) => `${file} imports ${path}`))
    expect(wrong).toEqual([])
  })

  it("packages/core names Cloudflare only in Platform.ts: add what you need there", () => {
    const wrong = files("packages/core/src/*.ts", ":!packages/core/src/Platform.ts").flatMap((file) =>
      lines(file, /\bfrom "(?:cloudflare:|@cloudflare\/)|\b(?:DurableObject(?:State|Storage|Namespace)|R2Bucket|SendEmail)\b/))
    expect(wrong).toEqual([])
  })

  it("scripts that run in people's copies with nothing installed import only Node at the top: use import() for the rest", () => {
    const seen = new Set<string>()
    const visit = (file: string): ReadonlyArray<string> => {
      if (seen.has(file)) return []
      seen.add(file)
      return Array.from(read(file).matchAll(/^(?:import|export) (?!type )(?:[^"]*? from )?"([^"]+)"/gm), ([, path]) => path!).flatMap((path) =>
        path.startsWith("node:") ? [] : path.startsWith(".") ? visit(join(file, "..", path)) : [`${file} imports ${path}`])
    }
    expect(["update", "releases", "deploy"].flatMap((name) => visit(`tooling/scripts/${name}.ts`))).toEqual([])
    expect(seen.size).toBeGreaterThanOrEqual(3)
  })
})

describe("what we install", () => {
  const wanted = files("package.json", "*/package.json").flatMap((file) => {
    const { dependencies, devDependencies } = JSON.parse(read(file)) as Record<string, Record<string, string> | undefined>
    return Object.entries({ ...dependencies, ...devDependencies }).map(([name, version]) => ({ file, name, version }))
  })

  it("is pinned to an exact version", () => {
    expect(wanted.length).toBeGreaterThan(20)
    expect(wanted.filter(({ version }) => version !== "workspace:*" && !/^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(version))).toEqual([])
  })

  it("has one version of Effect: upgrade effect and every @effect package together", () => {
    const effect = wanted.filter(({ name }) => name === "effect" || (name.startsWith("@effect/") && name !== "@effect/tsgo"))
    expect(new Set(effect.map(({ version }) => version)).size).toBe(1)
  })
})

describe("our workflows", () => {
  it("run only in our own repository, not in copies: start each job from `if: github.repository == 'praveenjuge/aruvi'`", () => {
    const open = files(".github/workflows/*.yml").flatMap((file) => {
      const jobs = read(file).split(/^jobs:\n/m)[1]!.split(/^(?= {2}[\w-]+:$)/m).filter((job) => /^ {2}[\w-]+:/.test(job))
      expect(jobs.length).toBeGreaterThan(0)
      const guarded = new Set<string>()
      return jobs.filter((job) => {
        const name = /^ {2}([\w-]+):/.exec(job)![1]!
        const needs = /^ {4}needs: \[?([^\]\n]+)/m.exec(job)?.[1]?.split(/, */) ?? []
        const safe = /^ {4}if: github\.repository == 'praveenjuge\/aruvi'/m.test(job) ||
          (needs.some((need) => guarded.has(need)) && !/always\(\)|!cancelled\(\)|failure\(\)/.test(/^ {4}if:.*$/m.exec(job)?.[0] ?? ""))
        if (safe) guarded.add(name)
        return !safe
      }).map((job) => `${file} ${job.split("\n")[0]!.trim()}`)
    })
    expect(open).toEqual([])
  })
})

describe("the look of the app", () => {
  it("every icon is drawn from the logo as it is now (run `pnpm --dir apps/web brand`)", () => {
    const logo = read("apps/web/src/favicon.svg")
    const mark = createHash("sha256").update(logo).digest("hex")
    const icons = files("apps/*/icon-*.png", "apps/*/apple-touch-icon.png")
    expect(icons.length).toBeGreaterThanOrEqual(9)
    expect(icons.filter((file) => !readFileSync(join(root, file)).includes(`Logo\0${mark}`))).toEqual([])
    expect(["apps/docs/public/logo.svg", "apps/docs/public/favicon.svg"].filter((file) => read(file) !== logo)).toEqual([])
  })

  const styles = files("apps/web/src/*.css", "apps/extension/src/*.css")

  it("takes its colours from the tokens in styles.css", () => {
    const wrong = [...styles, ...files("apps/web/src/*.ts", "apps/extension/src/*.ts", ":!apps/extension/src/badge.ts")].flatMap((file) =>
      lines(file, /(?:^|[\s"'(,:])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?=[\s"'),;]|$)|\b(?:rgb|hsl|oklch)a?\(/))
      .filter((line) => !/^\S*styles\.css:\d+ --[\w-]+: light-dark\(/.test(line) && !/--tp-/.test(line))
    expect(wrong).toEqual([])
  })

  it("casts only the shadows in styles.css: any other box-shadow draws a ring", () => {
    const wrong = styles.flatMap((file) => lines(file, /box-shadow: (?!none|(?:inset )?0 0 0 |var\(--shadow-)/)).filter((line) => !line.includes("transition"))
    expect(wrong).toEqual([])
  })

  it("no page's key repeats one that works everywhere, since the page would never get it", () => {
    const bare = (file: string) => Array.from(read(file).matchAll(/\{ key: "([^"]+)", (?!mod|.*whileTyping)/g), ([, key]) => key!)
    const shell = "apps/web/src/shell/Workspace.ts"
    const everywhere = [...bare(shell), ...Array.from(read(shell).matchAll(/\{ keys: \["([^"]+)"/g), ([, key]) => key!)].filter((key) => key !== "Escape")
    expect(everywhere).toContain("n")
    const wrong = files("apps/web/src/pages/*.ts", "apps/web/src/components/*.ts").flatMap((file) =>
      bare(file).filter((key) => everywhere.includes(key)).map((key) => `${file} uses ${key}`))
    expect(wrong).toEqual([])
  })

  it("a menu's button that also has a tooltip has an id, or the menu opens in the corner of the window", () => {
    const wrong = files("apps/web/src/*.ts").flatMap((file) =>
      Array.from(read(file).matchAll(/menu\.trigger\([\s\S]{0,240}?tooltip\.trigger\((.*)/g), ([, button]) => button!)
        .filter((button) => !button.includes(".id(")).map((button) => `${file}: ${button}`))
    expect(wrong).toEqual([])
  })
})
