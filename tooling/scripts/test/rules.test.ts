import { describe, expect, it } from "vitest"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { PASSWORD_LENGTH } from "../../../packages/api/src/AuthErrors.ts"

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

describe("what the server says", () => {
  it("each state it can be in is named in the web app, so none is shown as another", () => {
    // Where a change came from, which the app has no use for, and a note's page, which is never fetched.
    const unsaid = ["web", "rest", "mcp", "reminders", "skipped"]
    const web = files("apps/web/src/*.ts", ":!apps/web/src/locales/*").map(read).join("\n")
    const states = files("packages/api/src/SessionApi.ts", "packages/api/src/domain/*.ts").flatMap((file) =>
      Array.from(read(file).matchAll(/Schema\.Literals\(\[([^\]]+)\]\)/g), ([, all]) => Array.from(all!.matchAll(/"([^"]+)"/g), ([, state]) => ({ file, state: state! }))).flat())
    expect(states.length).toBeGreaterThan(30)
    expect(states.filter(({ state }) => !unsaid.includes(state) && !new RegExp(`"${state}"|\\b${state}:`).test(web)).map(({ file, state }) => `${file}: ${state}`)).toEqual([])
  })

  it("says how long a password may be in every language as the server has it", () => {
    const { min, max } = PASSWORD_LENGTH
    const said = files("apps/web/src/strings.ts", "apps/web/src/locales/*.ts").map((file) => [file, ...Array.from(read(file).matchAll(/passwordToo(?:Short|Long): "[^"\d]*(\d+)/g), ([, number]) => Number(number))])
    expect(said.length).toBeGreaterThan(5)
    expect(said.filter(([, short, long]) => short !== min || long !== max)).toEqual([])
  })

  it("tells errors apart by their code or tag, never by their words, which change and are translated", () => {
    const wrong = files("apps/web/src/*.ts", "apps/extension/src/*.ts").flatMap((file) => lines(file, /\.test\((?:\w+\.)?message\)|\bmessage\.(?:includes|match|startsWith|endsWith)\(|\bmessage === ["'`](?!string\b)/))
    expect(wrong).toEqual([])
  })

  it("refuses a sign-in through `refuse`, whose codes the web app must have words for", () => {
    expect(files("apps/worker/src/*.ts").flatMap((file) => lines(file, /new APIError\((?!status, \{ code, message \}\))/))).toEqual([])
  })
})

describe("our tests", () => {
  it("get half a minute each: Vitest's own five seconds are too few on a busy machine", () => {
    const wrong = files("vitest.config.ts", "*/vitest.config.ts").filter((file) => Number(/testTimeout(?:: | = )([\d_]+)/.exec(read(file))?.[1]?.replaceAll("_", "") ?? 0) < 30_000)
    expect(wrong).toEqual([])
  })

  it("on phones wait as long as the others do before they fail: use `patience`", () => {
    const swift = files("apps/ios/UITests/*.swift", "apps/ios/MacTests/*.swift").flatMap((file) => lines(file, /XCTAssert\w*\(.*(?:waitForExistence|waitForNonExistence)\(timeout: [\d.]+\)/))
    const kotlin = files("apps/android/app/src/androidTest/*.kt").flatMap((file) => lines(file, /^\s*(?!.*runCatching)app\.waitUntil\w*\((?:"[^"]*", )?(?:timeoutMillis = )?[\d_]+/))
    expect([...swift, ...kotlin]).toEqual([])
  })

  it("and the app's code for both iPhone and Mac import UIKit or AppKit only between #if and #endif", () => {
    const wrong = files("apps/ios/Kit/*.swift", "apps/ios/Tests/*.swift", "apps/ios/App/*.swift", "apps/ios/Shared/*.swift", "apps/ios/Share/*.swift", "apps/ios/Widget/*.swift", "apps/ios/UITests/*.swift").flatMap((file) => {
      let depth = 0
      return read(file).split("\n").flatMap((line, index) => {
        if (line.startsWith("#if")) depth++
        if (line.startsWith("#endif")) depth--
        return depth === 0 && /^(?:@testable )?import (?:UIKit|AppKit)$/.test(line) ? [`${file}:${index + 1} ${line}`] : []
      })
    })
    expect(wrong).toEqual([])
  })
})

describe("what we install", () => {
  const wanted = files("package.json", "*/package.json").flatMap((file) => {
    const { dependencies, devDependencies } = JSON.parse(read(file)) as Record<string, Record<string, string> | undefined>
    return Object.entries({ ...dependencies, ...devDependencies }).map(([name, version]) => ({ file, name, version }))
  })

  it("names each GitHub Action by its commit, also in the workflow people's copies get: a tag can be moved to other code", () => {
    const used = files(".github/*.yml", "packages/core/src/ops/UpdateWorkflow.ts").flatMap((file) => lines(file, /\buses: (?!\.\/)/))
    expect(used.length).toBeGreaterThan(10)
    expect(used.filter((line) => !/uses: [\w./-]+@[0-9a-f]{40}\b/.test(line))).toEqual([])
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

  it("lets every column shrink, or a wide table or a long word in one stretches the page: write minmax(0, 1fr), not 1fr", () => {
    expect(read("apps/web/src/styles.css")).toContain("* { grid-auto-columns: minmax(0, 1fr); }")
    const columns = styles.flatMap((file) => lines(file, /grid-template-columns:/)).map((line) => ({ line, tracks: /grid-template-columns: ([^;]+)/.exec(line)![1]! }))
    expect(columns.length).toBeGreaterThan(20)
    expect(columns.filter(({ tracks }) => /[\d.]+fr/.test(tracks.replace(/minmax\((?:0|[\d.]+rem|min\(100%, [\d.]+rem\)), [\d.]+fr\)/g, ""))).map(({ line }) => line)).toEqual([])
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

describe("the iPhone, iPad and Mac app", () => {
  it("does everything in Settings itself, without sending anyone to the web", () => {
    const settings = readFileSync(join(root, "apps/ios/App/SettingsView.swift"), "utf8")
    expect(settings.match(/https?:|origin\.appending|\bLink\(|\bopenURL\b|\.open\(|\bvisit\(|SafariView/g) ?? []).toEqual([])
  })

  const swift = files("apps/ios/App/*.swift", "apps/ios/Share/*.swift", "apps/ios/Widget/*.swift", "apps/ios/Shared/*.swift", "apps/ios/Kit/*.swift")
  const folder = "apps/ios/Shared/Assets.xcassets/Icons"
  const listed = read("apps/ios/scripts/icons.txt").trim().split("\n").map((line) => line.split(" ")[0]!)

  it("says everything in seven languages, with the same blanks to fill in", () => {
    type Unit = { readonly stringUnit?: { readonly value: string }; readonly variations?: { readonly plural: Record<string, { readonly stringUnit: { readonly value: string } }> } }
    const blanks = (text: string) => (text.match(/%(?:\d\$)?(?:@|lld)/g) ?? []).map((blank) => blank.replace(/\d\$/, "")).sort().join(" ")
    const wrong = files("apps/ios/*.xcstrings").flatMap((file) => {
      const { strings } = JSON.parse(read(file)) as { readonly strings: Record<string, { readonly localizations?: Record<string, Unit> }> }
      return Object.entries(strings).flatMap(([key, { localizations = {} }]) =>
        ["es", "de", "fr", "pt", "ja", "ta"].flatMap((language) => {
          const unit = localizations[language]
          const texts = Object.values(unit?.variations?.plural ?? {}).concat(unit?.stringUnit ? [{ stringUnit: unit.stringUnit }] : []).map(({ stringUnit }) => stringUnit.value)
          return texts.length > 0 && texts.every((text) => text !== "" && blanks(text) === blanks(key)) ? [] : [`${file} ${language}: ${key}`]
        }))
    })
    expect(wrong).toEqual([])
  })

  it("takes its icons from Vadivam: add yours to apps/ios/scripts/icons.txt and run icons.sh beside it", () => {
    // Shortcuts takes only Apple's own symbols for its tiles.
    const wrong = swift.flatMap((file) => lines(file, /\bsystem(?:Name|Image|SymbolName|ImageName)\b/)).filter((line) => !/^\S+ AppShortcut\(/.test(line))
    expect(wrong).toEqual([])
  })

  it("has the icons on its list, no more and no fewer, and uses each of them", () => {
    const cases = read("apps/ios/Shared/Icon.swift").split("var name")[0]!.split("\n").filter((line) => line.startsWith("    case "))
      .flatMap((line) => line.slice(9).split(", ")).map((one) => /^(\w+)(?: = "(.+)")?$/.exec(one)!).map(([, name, file]) => ({ name: name!, file: `i.${file ?? name}` }))
    const drawn = files(`${folder}/*.svg`).map((file) => file.split("/").at(-1)!.replace(".svg", ""))
    expect(listed.flatMap((name) => [name, `${name}.small`]).toSorted()).toEqual(drawn.toSorted())
    expect(listed.toSorted()).toEqual(cases.map(({ file }) => file).toSorted())
    const code = swift.filter((file) => !file.endsWith("/Icon.swift")).map(read).join("\n")
    expect(cases.filter(({ name }) => !new RegExp(`\\.${name}\\b`).test(code)).map(({ name }) => name)).toEqual([])
  })

  it.each([
    { where: "in menus are as large as Apple's symbols", suffix: "", least: 50, middle: [74, 82] },
    { where: "everywhere else are a little smaller", suffix: ".small", least: 38, middle: [57, 64] }
  ])("its icons $where", ({ suffix, least, middle }) => {
    // The small drawing is what the system makes every other size from. A capital letter is 70 tall there, and most of Apple's symbols are 75 to 90 across.
    const across = listed.map((name) => {
      const file = `${folder}/${name}${suffix}.symbolset/${name}${suffix}.svg`
      const drawing = /id="Regular-S"[\s\S]*?<\/g>/.exec(read(file))?.[0] ?? ""
      const numbers = Array.from(drawing.matchAll(/ d="([^"]+)"/g)).flatMap(([, path]) => path!.match(/-?\d+(?:\.\d+)?/g)!.map(Number))
      if (numbers.length === 0) return { name, size: 0 }
      const span = (values: ReadonlyArray<number>) => Math.max(...values) - Math.min(...values)
      // The longer side, since some are flat by nature.
      return { name, size: Math.max(span(numbers.filter((_, index) => index % 2 === 0)), span(numbers.filter((_, index) => index % 2 === 1))) }
    })
    expect(across.filter(({ size }) => size < least).map(({ name }) => name)).toEqual([])
    const median = across.map(({ size }) => size).toSorted((a, b) => a - b)[Math.floor(across.length / 2)]
    expect(median).toBeGreaterThan(middle[0]!)
    expect(median).toBeLessThan(middle[1]!)
  })
})

describe("the Android app", () => {
  const kotlin = files("apps/android/app/src/main/*.kt")
  const symbols = "apps/android/app/src/main/kotlin/com/praveenjuge/aruvi/Symbols.kt"

  it("takes its icons from Vadivam: add yours to Symbols.kt", () => {
    // The logo is the one picture of its own, and also what the launcher shows.
    const wrong = kotlin.flatMap((file) => lines(file, file === symbols ? /\bget\(\) =(?! VadivamIcons\.\w+$)/ : /\bVadivam|\bIcons\.|ImageVector\.(?:Builder|vectorResource)|painterResource\((?!R\.drawable\.icon_foreground\))/))
    expect(wrong).toEqual([])
    expect(files("apps/android/app/src/main/res/drawable*").map((file) => file.split("/").at(-1))).toEqual(["icon_foreground.xml"])
  })

  it("uses every icon on its list", () => {
    const code = kotlin.filter((file) => file !== symbols).map(read).join("\n")
    const names = Array.from(read(symbols).matchAll(/val (\w+) get/g)).map(([, name]) => name!)
    expect(names.filter((name) => !new RegExp(`Symbols\\.${name}\\b`).test(code))).toEqual([])
  })

  it("has no words in its code: they belong in the iPhone app's catalog, or in strings.json when only Android says them", () => {
    const said = /(?:\bText\(|\b(?:text|title|label|contentDescription|says|onClickLabel|onLongClickLabel|verbatim) = (?:\{ Text\()?)"(?=[^"]*\p{L}{2})(?!\$\w+"|\$\{[^"]*\}")/u
    expect(kotlin.flatMap((file) => lines(file, said)).concat(files("apps/android/app/src/main/*.xml").flatMap((file) => lines(file, /<string (?![^>]*translatable="false")|android:(?:text|label|contentDescription)="(?!@)/)))).toEqual([])
  })

  it("says what only it says in seven languages", () => {
    const own = JSON.parse(read("apps/android/strings.json")) as Record<string, Record<string, string>>
    const blanks = (text: string) => (text.match(/%(?:\d\$)?(?:@|lld)/g) ?? []).sort().join(" ")
    expect(Object.entries(own).filter(([, texts]) => !["en", "es", "de", "fr", "pt", "ja", "ta"].every((language) => texts[language] && blanks(texts[language]) === blanks(texts["en"]!))).map(([name]) => name)).toEqual([])
  })
})

it("the stores' pictures don't ask to be turned: the stores do as they're told, and show them on their side", () => {
  const turned = files("apps/*/store/*.jpg", "apps/*/store/*.png").filter((file) => {
    const start = readFileSync(join(root, file)).subarray(0, 4096)
    const [big, little] = [start.indexOf("011200030000000100", "hex"), start.indexOf("1201030001000000", "hex")]
    return (big >= 0 && start[big + 9] !== 1) || (little >= 0 && start[little + 8] !== 1)
  })
  expect(turned).toEqual([])
})
