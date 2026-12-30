import { workerSettings } from "../../../packages/api/src/urls.ts"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { UPDATE_WORKFLOW, updatesPage, WORKFLOW_PATH, parseCopySource } from "../../../packages/core/src/ops/UpdateWorkflow.ts"
import { build, deploy, readOwnConfig, type Run } from "../deploy.ts"
import { type GitHubRelease, nextRelease, SOURCE, WAIT } from "../releases.ts"

const root = join(import.meta.dirname, "../../..")
const now = Date.parse("2027-02-10T06:00:00Z")
const digest = "a".repeat(64)
const release = (version: string, age: number, more: Partial<GitHubRelease> = {}): GitHubRelease => ({
  tag_name: `v${version}`,
  draft: false,
  prerelease: false,
  body: "### Features\n\n* a new thing",
  assets: [{ name: SOURCE, created_at: new Date(now - age).toISOString(), digest: `sha256:${digest}` }],
  ...more
})
const security = { body: "### Bug Fixes\n\n* **security:** check every redirect" }
const next = (releases: ReadonlyArray<GitHubRelease>, right: "away" | "after the wait" = "after the wait") => nextRelease(releases, "0.2.9", now, right)?.version

describe("the release a copy moves to", () => {
  it("is the newest that has been out for three days", () => {
    expect(next([release("0.4.0", WAIT - 1), release("0.2.10", WAIT), release("0.3.0", WAIT)])).toBe("0.3.0")
    expect(next([release("0.4.0", WAIT - 1)])).toBeUndefined()
    expect(next([release("0.4.0", WAIT - 1)], "away")).toBe("0.4.0")
  })

  it("is taken at once when it fixes a security problem", () => {
    expect(next([release("0.4.0", 0), release("0.3.1", 0, security), release("0.3.0", WAIT)])).toBe("0.3.1")
  })

  it("is never an older one, a draft, a preview, or one whose tests haven't passed", () => {
    expect(next([release("0.2.9", WAIT), release("0.2.8", WAIT, security), release("0.1.0", WAIT)], "away")).toBeUndefined()
    expect(next([release("0.5.0", WAIT, { draft: true }), release("0.5.0", WAIT, { prerelease: true }), release("0.5.0", WAIT, { assets: [] })], "away")).toBeUndefined()
  })
})

const copyAndRelease = () => {
  const dir = mkdtempSync(join(tmpdir(), "aruvi-test-"))
  const copy = join(dir, "copy")
  const source = join(dir, "aruvi")
  mkdirSync(copy)
  mkdirSync(source)
  writeFileSync(join(copy, "package.json"), JSON.stringify({ version: "0.2.0" }))
  writeFileSync(join(source, "package.json"), JSON.stringify({ version: "0.3.0", packageManager: "pnpm@12.1.0+sha512.abc" }))
  writeFileSync(join(source, "id"), dir)
  execFileSync("tar", ["-czf", join(dir, SOURCE), "-C", dir, "aruvi"])
  const archive = new Uint8Array(readFileSync(join(dir, SOURCE)))
  const pin = (version: string, sha256 = createHash("sha256").update(archive).digest("hex")) =>
    writeFileSync(join(copy, "aruvi-release.json"), JSON.stringify({ version, sha256 }))
  const commands: Array<{ command: string; version: string; env: unknown }> = []
  const options = {
    get: async () => archive,
    run: (command: ReadonlyArray<string>, cwd: string, env?: Record<string, string>) => {
      commands.push({ command: command.join(" "), version: JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")).version, env })
      if (/ build$|build\.ts$/.test(command.join(" "))) {
        mkdirSync(join(cwd, "apps/web/dist"), { recursive: true })
        writeFileSync(join(cwd, "apps/web/dist/index.html"), "")
      }
    }
  }
  const start = async (steps = "build and deploy") => {
    if (steps === "build and deploy") await build(copy, options)
    await deploy(copy, ["--dry-run"], options)
  }
  return { copy, pin, start, commands }
}

describe("a deploy", () => {
  it.each(["build and deploy", "deploy alone"])("fetches the release a copy is on once, and lets it deploy itself with its own tools: %s", async (steps) => {
    const { copy, pin, start, commands } = copyAndRelease()
    pin("0.3.0")
    await start(steps)
    const env = { ARUVI_COPY: copy }
    expect(commands).toEqual([
      { command: "npx --yes pnpm@12.1.0 install --frozen-lockfile", version: "0.3.0", env: undefined },
      { command: "npx --yes pnpm@12.1.0 run build", version: "0.3.0", env },
      { command: "npx --yes pnpm@12.1.0 run deploy --dry-run", version: "0.3.0", env }
    ])
  })

  it("refuses a file that isn't the one released", async () => {
    const { pin, start, commands } = copyAndRelease()
    pin("0.3.0", digest)
    await expect(start()).rejects.toThrow("isn't the file that was released")
    expect(commands).toEqual([])
  })

  it("uses the copy's own code when that's as new", async () => {
    const { pin, start, commands } = copyAndRelease()
    pin("0.2.0")
    await start()
    expect(commands.map(({ command, version }) => [command, version])).toEqual([
      ["node apps/web/scripts/build.ts", "0.2.0"],
      ["npx wrangler deploy --dry-run", "0.2.0"]
    ])
  })

  it("keeps the copy's name, bucket and domain, and takes everything else from the release", async () => {
    const { copy } = copyAndRelease()
    writeFileSync(join(copy, "wrangler.jsonc"), `{
      // Changed by its owner.
      "name": "my-links", "main": "old.ts", "compatibility_date": "2026-01-01", "workers_dev": false,
      "routes": [{ "pattern": "links.example.com", "custom_domain": true }],
      "r2_buckets": [{ "binding": "FILES", "bucket_name": "my-files" }]
    }`)
    const dir = mkdtempSync(join(tmpdir(), "aruvi-test-"))
    for (const file of ["package.json", "wrangler.jsonc"]) writeFileSync(join(dir, file), readFileSync(join(root, file)))
    const commands: Array<string> = []
    await deploy(dir, [], { copy, run: (command) => void commands.push(command.join(" ")) })
    expect(commands.at(-1)).toBe("npx wrangler deploy --config wrangler.copy.json")
    expect(JSON.parse(readFileSync(join(dir, "wrangler.copy.json"), "utf8"))).toEqual({
      ...await readOwnConfig(root),
      name: "my-links",
      workers_dev: false,
      routes: [{ pattern: "links.example.com", custom_domain: true }],
      r2_buckets: [{ binding: "FILES", bucket_name: "my-files" }]
    })
  })
})

describe("a deploy that Cloudflare stops", () => {
  const deployWith = async (...failures: ReadonlyArray<number>) => {
    const { copy } = copyAndRelease()
    mkdirSync(join(copy, "apps/web/dist"), { recursive: true })
    writeFileSync(join(copy, "apps/web/dist/index.html"), "")
    const left = [...failures]
    let tries = 0
    const run: Run = (_command, _cwd, env) => {
      tries++
      const code = left.shift()
      if (env?.["WRANGLER_OUTPUT_FILE_PATH"] !== undefined) {
        const entry = code === undefined ? { type: "deploy", version: 1 } : { type: "command-failed", version: 1, code }
        appendFileSync(env["WRANGLER_OUTPUT_FILE_PATH"], `${JSON.stringify(entry)}\n`)
      }
      if (code !== undefined) throw new Error(`stopped with ${code}`)
    }
    const error = await deploy(copy, [], { run }).then(() => undefined, (error: Error) => error.message)
    return { tries, error }
  }

  it("starts over once when the connection dropped and the upload's token was already used", async () => {
    expect(await deployWith(100312)).toEqual({ tries: 2, error: undefined })
    expect(await deployWith(100312, 100312)).toEqual({ tries: 2, error: "stopped with 100312" })
  })

  it("isn't tried again for anything else", async () => {
    expect(await deployWith(10021)).toEqual({ tries: 1, error: "stopped with 10021" })
  })
})

describe("a copy's updates", () => {
  const told = async (copy: string, branch: string | undefined) => {
    const commands: Array<ReadonlyArray<string>> = []
    if (branch === undefined) delete process.env["WORKERS_CI_BRANCH"]
    else process.env["WORKERS_CI_BRANCH"] = branch
    try {
      mkdirSync(join(copy, "apps/web/dist"), { recursive: true })
      writeFileSync(join(copy, "apps/web/dist/index.html"), "")
      await deploy(copy, [], { run: (command) => void commands.push(command) })
    } finally {
      delete process.env["WORKERS_CI_BRANCH"]
    }
    const command = commands.at(-1)!
    return command.includes("--var") ? command[command.indexOf("--var") + 1]!.replace(/^ARUVI_SOURCE:/, "") : undefined
  }

  it("are off after the deploy button, which leaves workflows out, and on once the file GitHub is given is there", async () => {
    const { copy } = copyAndRelease()
    execFileSync("git", ["init", "-q", copy])
    execFileSync("git", ["-C", copy, "remote", "add", "origin", "https://x-access-token:secret@github.com/someone/my-links.git"])
    const before = await told(copy, "main")
    expect(before).toBe("someone/my-links main off")

    const page = new URL(updatesPage(parseCopySource(before)!))
    expect(page.origin + page.pathname).toBe("https://github.com/someone/my-links/new/main")
    // GitHub refuses addresses over about 8,000 characters.
    expect(page.href.length).toBeLessThan(6000)
    const file = join(copy, page.searchParams.get("filename")!)
    mkdirSync(join(file, ".."), { recursive: true })
    writeFileSync(file, page.searchParams.get("value")!)
    const after = await told(copy, "main")
    expect(after).toBe("someone/my-links main on")
    expect(updatesPage(parseCopySource(after)!)).toBe("https://github.com/someone/my-links/actions/workflows/update.yml")
  })

  it("aren't offered where a commit wouldn't deploy anything", async () => {
    const { copy } = copyAndRelease()
    execFileSync("git", ["init", "-q", copy])
    expect(await told(copy, "main")).toBeUndefined()
    execFileSync("git", ["-C", copy, "remote", "add", "origin", "https://github.com/someone/my-links"])
    expect(await told(copy, undefined)).toBeUndefined()
    expect(parseCopySource(undefined)).toBeNull()
    expect(parseCopySource("not a repository")).toBeNull()
  })

  const copyOnGitHub = () => {
    const dir = mkdtempSync(join(tmpdir(), "aruvi-test-"))
    const [copy, source, github] = ["copy", "aruvi", "github.git"].map((name) => join(dir, name)) as [string, string, string]
    for (const place of [copy, source]) {
      mkdirSync(join(place, "tooling/scripts"), { recursive: true })
      for (const file of ["update.ts", "releases.ts", "deploy.ts"]) writeFileSync(join(place, "tooling/scripts", file), readFileSync(join(root, "tooling/scripts", file)))
      writeFileSync(join(place, "package.json"), JSON.stringify({ type: "module", version: place === copy ? "0.2.0" : "0.3.0" }))
    }
    appendFileSync(join(source, "tooling/scripts/releases.ts"), `\n// Fixed in 0.3.0 ${dir}\n`)
    writeFileSync(join(source, "tooling/scripts/helper.ts"), "export {}\n")
    execFileSync("tar", ["-czf", join(dir, SOURCE), "-C", dir, "aruvi"])
    const sha256 = createHash("sha256").update(readFileSync(join(dir, SOURCE))).digest("hex")
    const newer = release("0.3.0", 0)
    writeFileSync(join(dir, "github.js"), `import { readFileSync } from "node:fs"
      globalThis.fetch = async (url, init) => String(url).endsWith("/v0.3.0/${SOURCE}") ? new Response(readFileSync(${JSON.stringify(join(dir, SOURCE))}))
        : init?.headers.authorization === "Bearer a-token"
        ? Response.json(${JSON.stringify([{ ...newer, assets: newer.assets.map((asset) => ({ ...asset, digest: `sha256:${sha256}` })) }])}) : new Response("rate limited", { status: 403 })`)
    const git = (...args: ReadonlyArray<string>) => execFileSync("git", ["-C", copy, ...args], { encoding: "utf8", stdio: "pipe" })
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", github])
    git("init", "-q", "-b", "main")
    git("remote", "add", "origin", github)
    git("add", "--all")
    git("-c", "user.name=Someone", "-c", "user.email=someone@example.com", "commit", "-qm", "A copy")
    git("push", "-qu", "origin", "main")
    const token = /    env:\n      (\w+): \$\{\{ github\.token \}\}\n    steps:/.exec(UPDATE_WORKFLOW)?.[1] ?? "NONE"
    const env = { PATH: process.env["PATH"], HOME: dir, [token]: "a-token" }
    const run = () => {
      execFileSync("node", ["--import", join(dir, "github.js"), "tooling/scripts/update.ts", "--now"], { cwd: copy, stdio: "pipe", env })
      const commit = /      - run: \|\n((?:          .*\n?)+)/.exec(UPDATE_WORKFLOW)![1]!
      execFileSync("bash", ["-e", "-c", commit], { cwd: copy, stdio: "pipe", env })
    }
    return { run, sha256, onGitHub: (file: string) => git("show", `origin/main:${file}`), commits: () => git("log", "--format=%s", "origin/main").trim().split("\n") }
  }

  it("name the release and bring its scripts, so a mistake in them can still be fixed in every copy", () => {
    const { run, sha256, onGitHub, commits } = copyOnGitHub()
    run()
    expect(JSON.parse(onGitHub("aruvi-release.json"))).toEqual({ version: "0.3.0", sha256 })
    expect(onGitHub("tooling/scripts/releases.ts")).toContain("Fixed in 0.3.0")
    expect(onGitHub("tooling/scripts/helper.ts")).toBe("export {}\n")
    expect(JSON.parse(onGitHub("package.json")).version).toBe("0.2.0")
    run()
    expect(commits()).toEqual(["Update Aruvi to 0.3.0", "A copy"])
  })

  it("run a script that every copy has, and the file isn't in our own repository, where it would never reach one", () => {
    const scripts = [...UPDATE_WORKFLOW.matchAll(/node (tooling\/\S+)/g)].map(([, file]) => file!)
    expect(scripts).toEqual(["tooling/scripts/update.ts"])
    for (const file of scripts) expect(existsSync(join(root, file))).toBe(true)
    expect(existsSync(join(root, WORKFLOW_PATH))).toBe(false)
  })
})

it("has a library in use move to a new version within a minute, like the web app it serves", async () => {
  const { durable_objects } = await readOwnConfig(root) as { durable_objects: { code_update_strategy?: { max_delay?: number } } }
  // Cloudflare's own choice is five minutes.
  expect(durable_objects.code_update_strategy?.max_delay ?? 300).toBeLessThanOrEqual(60)
})

it("keeps the addresses someone added in Cloudflare's dashboard, on every deploy and update", async () => {
  expect(await readOwnConfig(root)).toMatchObject({ keep_vars: true })
})

it("a new Aruvi links to its own settings on Cloudflare, and to the list of Workers from any other address", () => {
  expect(workerSettings("my-links.someone.workers.dev")).toBe("https://dash.cloudflare.com/?to=/:account/workers/services/view/my-links/production/settings")
  for (const other of ["links.example.com", "localhost", "a.b.c.workers.dev", "workers.dev"]) {
    expect(workerSettings(other), other).toBe("https://dash.cloudflare.com/?to=/:account/workers-and-pages")
  }
})

it("fills in both commands on Cloudflare's setup page, explains the bucket, and asks for nothing to type", () => {
  const { scripts, cloudflare } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
  expect(scripts.build).toBe("node tooling/scripts/deploy.ts build")
  expect(scripts.deploy).toBe("node tooling/scripts/deploy.ts deploy")
  expect(Object.keys(cloudflare.bindings)).toEqual(["FILES"])
  expect(cloudflare.bindings.FILES.description).toContain("Location hint")
  // Cloudflare asks for whatever is in these, and hides what people type. The emails are set up from Aruvi's first page.
  for (const file of [".dev.vars.example", ".env.example"]) expect(existsSync(join(root, file)), file).toBe(false)
})

describe("our own workflows", () => {
  const folder = join(root, ".github/workflows")
  it.each(readdirSync(folder))("%s does nothing in someone's copy", (file) => {
    const jobs = readFileSync(join(folder, file), "utf8").split(/^jobs:\n/m)[1]!.split(/^(?=  [\w-]+:$)/m).filter((job) => /^  [\w-]+:/.test(job))
    expect(jobs.length).toBeGreaterThan(0)
    for (const job of jobs) {
      if (!/^    needs: /m.test(job)) expect(job).toContain("if: github.repository == 'praveenjuge/aruvi'")
    }
  })
})

it("tells people to install the package that's published, whose name isn't the command's", () => {
  const read = (file: string) => readFileSync(join(root, file), "utf8")
  const name = /^  name: "(.+)",$/m.exec(read("apps/cli/scripts/build.ts"))![1]
  expect(read(".github/workflows/release.yml")).toContain(`npm view "${name}@$VERSION"`)
  for (const file of ["apps/cli/README.md", "apps/docs/content/(connect)/03-cli.mdx"]) {
    const named = Array.from(read(file).matchAll(/(?:npm install -g|npx) ([@\w/-]+)/g), ([, named]) => named)
    expect(new Set(named), file).toEqual(new Set([name]))
  }
})
